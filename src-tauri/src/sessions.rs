use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::cleanup;
use crate::environment::{self, DockerCli};

const MAX_COLS: u16 = 500;
const MAX_ROWS: u16 = 300;
const READ_BUFFER_SIZE: usize = 16 * 1024;
const FOREGROUND_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(4);

/// Embedded Bash probe that reports whether the foreground job of a session
/// is Hermes, a shell, or something else.
pub const FOREGROUND_SCRIPT: &str = include_str!("foreground_session.sh");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SessionKind {
    Hermes,
    Bash,
    Container,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSessionRequest {
    pub id: String,
    pub kind: SessionKind,
    #[serde(default)]
    pub container: Option<String>,
    /// Optional command pre-typed in a Bash tab (for example `vim config.json`).
    #[serde(default)]
    pub command: Option<String>,
    /// Hermes session ID to reopen with `hermes --resume <id>`.
    #[serde(default)]
    pub resume_id: Option<String>,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Clone, Serialize)]
struct OutputPayload {
    id: String,
    data: String,
}

#[derive(Clone, Serialize)]
struct ExitPayload {
    id: String,
}

#[derive(Debug, Clone)]
struct SessionMeta {
    token: String,
    /// Present for container sessions only.
    container: Option<String>,
    docker: Option<DockerCli>,
}

impl SessionMeta {
    fn cleanup(&self) {
        // Covers Hermes and Bash sessions, and for containers it also kills
        // the WSL-side docker CLI client when that backend is used.
        cleanup::cleanup_wsl_processes(&self.token);
        if let (Some(container), Some(cli)) = (self.container.as_deref(), self.docker) {
            cleanup::cleanup_container_processes(cli, container, &self.token);
        }
    }
}

struct Session {
    /// Kept alive for resizing; dropped during close so the PTY reaches EOF.
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    writer: Mutex<Option<Box<dyn Write + Send>>>,
    child: Mutex<Option<Box<dyn Child + Send + Sync>>>,
    meta: SessionMeta,
    closed: AtomicBool,
}

impl Session {
    fn write(&self, data: &[u8]) -> Result<(), String> {
        let mut guard = self
            .writer
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let writer = guard
            .as_mut()
            .ok_or_else(|| "The session is already closed.".to_string())?;
        writer
            .write_all(data)
            .and_then(|()| writer.flush())
            .map_err(|error| format!("Could not write to the terminal: {error}"))
    }

    fn resize(&self, cols: u16, rows: u16) -> Result<(), String> {
        if cols == 0 || rows == 0 {
            return Ok(());
        }
        let guard = self
            .master
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let Some(master) = guard.as_ref() else {
            return Ok(());
        };
        master
            .resize(PtySize {
                rows: rows.clamp(1, MAX_ROWS),
                cols: cols.clamp(2, MAX_COLS),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|error| format!("Could not resize the terminal: {error}"))
    }

    fn close(&self) {
        if self.closed.swap(true, Ordering::SeqCst) {
            return;
        }

        // Kill the Linux/container processes first while the PTY side is still
        // alive and a second command can target the same runtime. This is what
        // prevents background children from surviving the closed wsl.exe or
        // docker.exe client.
        self.meta.cleanup();

        {
            let mut child_guard = self
                .child
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some(mut child) = child_guard.take() {
                let _ = child.kill();
                let _ = child.wait();
            }
        }

        // Dropping the writer and the master closes the ConPTY, which lets the
        // reader thread reach EOF and exit.
        self.writer
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take();
        self.master
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .take();
    }
}

#[derive(Clone, Default)]
pub struct SessionManager {
    sessions: Arc<Mutex<HashMap<String, Arc<Session>>>>,
}

impl SessionManager {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn create_session(
        &self,
        app: &AppHandle,
        request: CreateSessionRequest,
    ) -> Result<(), String> {
        validate_session_id(&request.id)?;

        if self
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .contains_key(&request.id)
        {
            return Err("A tab with this ID is already open.".into());
        }

        // The token travels into the target environment and is the only way
        // cleanup can find every process of this tab, even after the tab
        // itself exited or was renamed.
        let token = format!("hermes-terminal-{}", request.id);
        let spec = build_launch(&request, &token)?;

        let cols = request.cols.clamp(2, MAX_COLS);
        let rows = request.rows.clamp(1, MAX_ROWS);

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|error| format!("Could not create the ConPTY pseudo-terminal: {error}"))?;

        let mut command = CommandBuilder::new(&spec.program);
        for argument in &spec.args {
            command.arg(argument);
        }

        let child = match pair.slave.spawn_command(command) {
            Ok(child) => child,
            Err(error) => {
                spec.meta.cleanup();
                return Err(format!(
                    "Could not start \"{}\" in ConPTY: {error}",
                    spec.program
                ));
            }
        };
        drop(pair.slave);

        let reader = match pair.master.try_clone_reader() {
            Ok(reader) => reader,
            Err(error) => {
                let mut child = child;
                let _ = child.kill();
                let _ = child.wait();
                spec.meta.cleanup();
                return Err(format!("Could not read the pseudo-terminal: {error}"));
            }
        };

        let mut writer = match pair.master.take_writer() {
            Ok(writer) => writer,
            Err(error) => {
                let mut child = child;
                let _ = child.kill();
                let _ = child.wait();
                spec.meta.cleanup();
                return Err(format!(
                    "Could not open the pseudo-terminal input: {error}"
                ));
            }
        };

        // A Hermes tab is launched exactly like typing the resolved `hermes`
        // path at an interactive Bash prompt: Bash keeps ownership of the PTY,
        // Hermes runs as its foreground job, and exiting Hermes returns to the
        // Bash prompt inside the same tab.
        if let Some(input) = spec.initial_input.as_deref() {
            if let Err(error) = writer
                .write_all(input.as_bytes())
                .and_then(|()| writer.flush())
            {
                let mut child = child;
                let _ = child.kill();
                let _ = child.wait();
                spec.meta.cleanup();
                return Err(format!(
                    "Could not send the startup command to the pseudo-terminal: {error}"
                ));
            }
        }

        let session = Arc::new(Session {
            master: Mutex::new(Some(pair.master)),
            writer: Mutex::new(Some(writer)),
            child: Mutex::new(Some(child)),
            meta: spec.meta,
            closed: AtomicBool::new(false),
        });

        {
            let mut sessions = self
                .sessions
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if sessions.contains_key(&request.id) {
                drop(sessions);
                session.close();
                return Err("A tab with this ID is already open.".into());
            }
            sessions.insert(request.id.clone(), Arc::clone(&session));
        }

        let app_handle = app.clone();
        let thread_id = request.id.clone();
        let spawn_result = thread::Builder::new()
            .name(format!("pty-{}", request.id))
            .spawn(move || read_loop(app_handle, thread_id, reader));

        if let Err(error) = spawn_result {
            let removed = self
                .sessions
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .remove(&request.id);
            if let Some(session) = removed {
                session.close();
            }
            return Err(format!(
                "Could not start reading the terminal: {error}"
            ));
        }

        Ok(())
    }

    fn session(&self, id: &str) -> Option<Arc<Session>> {
        self.sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .get(id)
            .cloned()
    }

    pub fn write(&self, id: &str, data: &[u8]) -> Result<(), String> {
        let session = self
            .session(id)
            .ok_or_else(|| "Session not found or already closed.".to_string())?;
        session.write(data)
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        // A resize can race with the tab closing; a missing session is not an error.
        if let Some(session) = self.session(id) {
            session.resize(cols, rows)?;
        }
        Ok(())
    }

    pub fn close_session(&self, id: &str) -> Result<(), String> {
        let session = self
            .sessions
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .remove(id);
        if let Some(session) = session {
            session.close();
        }
        Ok(())
    }

    pub fn close_all_sessions(&self) {
        let sessions: Vec<Arc<Session>> = {
            let mut guard = self
                .sessions
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            guard.drain().map(|(_, session)| session).collect()
        };
        for session in sessions {
            session.close();
        }
    }

    /// Foreground job of a WSL session, as "hermes", "bash", "container"
    /// (interactive `docker exec` into a container) or None when the job is
    /// something else / unknown. Container tabs keep their fixed title.
    pub fn session_activity(&self, id: &str) -> Result<Option<String>, String> {
        let Some(session) = self.session(id) else {
            return Ok(None);
        };
        if session.meta.container.is_some() {
            return Ok(None);
        }

        let token = session.meta.token.as_str();
        let args = [
            "-e",
            "bash",
            "-c",
            FOREGROUND_SCRIPT,
            "hermes-terminal-fg",
            token,
        ];
        let output = match environment::run_wsl(&args, FOREGROUND_TIMEOUT) {
            Ok(output) if output.success() => output,
            _ => return Ok(None),
        };

        match output.stdout.trim() {
            "hermes" => Ok(Some("hermes".to_string())),
            "bash" => Ok(Some("bash".to_string())),
            "container" => Ok(Some("container".to_string())),
            _ => Ok(None),
        }
    }
}

fn read_loop(app: AppHandle, id: String, mut reader: Box<dyn Read + Send>) {
    let mut buffer = [0_u8; READ_BUFFER_SIZE];

    loop {
        match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(length) => {
                // Base64 preserves bytes exactly; the frontend decodes to a
                // Uint8Array so xterm.js can handle UTF-8 sequences split
                // across two reads and arbitrary truecolor escape sequences.
                let data = STANDARD.encode(&buffer[..length]);
                let _ = app.emit(
                    "terminal:output",
                    OutputPayload {
                        id: id.clone(),
                        data,
                    },
                );
            }
            Err(error) if error.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        }
    }

    let _ = app.emit("terminal:exit", ExitPayload { id });
}

struct LaunchSpec {
    program: String,
    args: Vec<String>,
    /// Bytes written to the PTY once the child is running, before any user
    /// input. Used to auto-run Hermes inside an interactive Bash session.
    initial_input: Option<String>,
    meta: SessionMeta,
}

fn shell_quote(value: &str) -> String {
    if !value.is_empty()
        && value
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || "/._-+".contains(character))
    {
        value.to_string()
    } else {
        format!("'{}'", value.replace('\'', "'\\''"))
    }
}

fn validate_session_id(id: &str) -> Result<(), String> {
    let valid = !id.is_empty()
        && id.len() <= 80
        && id.chars().all(|character| {
            character.is_ascii_alphanumeric() || character == '-' || character == '_'
        });
    if valid {
        Ok(())
    } else {
        Err("Invalid session ID.".into())
    }
}

fn validate_container_name(container: &str) -> Result<(), String> {
    if container.starts_with("hermes-") && !container.chars().any(char::is_control) {
        Ok(())
    } else {
        Err("Invalid container name: the name must start with \"hermes-\".".into())
    }
}

const MAX_INITIAL_COMMAND: usize = 500;
const MAX_SESSION_ID: usize = 80;

fn validate_resume_id(id: &str) -> Result<(), String> {
    let valid = !id.is_empty()
        && id.len() <= MAX_SESSION_ID
        && id
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-' || character == '_');
    if valid {
        Ok(())
    } else {
        Err("Invalid Hermes session ID.".into())
    }
}

fn validate_initial_command(command: &str) -> Result<String, String> {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return Err("The initial command is empty.".into());
    }
    if trimmed.chars().count() > MAX_INITIAL_COMMAND {
        return Err(format!(
            "The initial command is longer than {MAX_INITIAL_COMMAND} characters."
        ));
    }
    if trimmed.chars().any(char::is_control) {
        return Err("The initial command contains control characters.".into());
    }
    Ok(trimmed.to_string())
}

fn wsl_bash_launch(token: &str, initial_input: Option<String>) -> LaunchSpec {
    LaunchSpec {
        program: "wsl.exe".to_string(),
        args: vec![
            "--cd".to_string(),
            "~".to_string(),
            "-e".to_string(),
            "env".to_string(),
            format!("HERMES_TERMINAL_SESSION={token}"),
            "TERM=xterm-256color".to_string(),
            "COLORTERM=truecolor".to_string(),
            "bash".to_string(),
            "-i".to_string(),
        ],
        initial_input,
        meta: SessionMeta {
            token: token.to_string(),
            container: None,
            docker: None,
        },
    }
}

/// Builds the Hermes tab launch once the executable path is known. Hermes runs
/// as Bash's foreground job so quitting it returns to the Bash prompt in the
/// same tab; `--resume` reopens an existing conversation.
fn build_hermes_launch(
    hermes_path: &str,
    token: &str,
    resume_id: Option<&str>,
) -> Result<LaunchSpec, String> {
    let quoted = shell_quote(hermes_path);
    let input = match resume_id {
        Some(id) => {
            validate_resume_id(id)?;
            format!("{quoted} --resume {}\n", shell_quote(id))
        }
        None => format!("{quoted}\n"),
    };
    Ok(wsl_bash_launch(token, Some(input)))
}

fn build_bash_launch(token: &str, command: Option<&str>) -> Result<LaunchSpec, String> {
    let input = match command {
        Some(command) => Some(format!("{}\n", validate_initial_command(command)?)),
        None => None,
    };
    Ok(wsl_bash_launch(token, input))
}

/// Builds a container tab launch for a validated container name and Docker CLI.
fn build_container_launch(
    container: &str,
    cli: DockerCli,
    token: &str,
) -> Result<LaunchSpec, String> {
    validate_container_name(container)?;

    let docker_args: Vec<String> = vec![
        "exec".to_string(),
        "-it".to_string(),
        "-w".to_string(),
        "/".to_string(),
        "-e".to_string(),
        format!("HERMES_TERMINAL_SESSION={token}"),
        "-e".to_string(),
        "TERM=xterm-256color".to_string(),
        "-e".to_string(),
        "COLORTERM=truecolor".to_string(),
        container.to_string(),
        "bash".to_string(),
        "-i".to_string(),
    ];

    let (program, args) = match cli {
        DockerCli::Wsl => {
            let mut args = vec![
                "-e".to_string(),
                "env".to_string(),
                format!("HERMES_TERMINAL_SESSION={token}"),
                "TERM=xterm-256color".to_string(),
                "COLORTERM=truecolor".to_string(),
                "docker".to_string(),
            ];
            args.extend(docker_args);
            ("wsl.exe".to_string(), args)
        }
        DockerCli::WindowsHost => ("docker.exe".to_string(), docker_args),
    };

    Ok(LaunchSpec {
        program,
        args,
        initial_input: None,
        meta: SessionMeta {
            token: token.to_string(),
            container: Some(container.to_string()),
            docker: Some(cli),
        },
    })
}

fn build_launch(request: &CreateSessionRequest, token: &str) -> Result<LaunchSpec, String> {
    match request.kind {
        SessionKind::Hermes => {
            // Resolve the executable through the same login/interactive shell
            // the user's WSL window uses; no installation path is assumed.
            let hermes_path = environment::resolve_hermes_path()?;
            build_hermes_launch(&hermes_path, token, request.resume_id.as_deref())
        }

        SessionKind::Bash => {
            environment::ensure_wsl_default()?;
            build_bash_launch(token, request.command.as_deref())
        }

        SessionKind::Container => {
            let container = request
                .container
                .as_deref()
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .ok_or_else(|| "No container was selected.".to_string())?
                .to_string();
            validate_container_name(&container)?;

            let cli = environment::detect_docker_cli()?;
            environment::ensure_container_active(cli, &container)?;
            build_container_launch(&container, cli, token)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_session_ids() {
        assert!(validate_session_id("550e8400-e29b-41d4-a716-446655440000").is_ok());
        assert!(validate_session_id("abc_DEF-123").is_ok());
        assert!(validate_session_id("").is_err());
        assert!(validate_session_id("with space").is_err());
        assert!(validate_session_id("../../etc").is_err());
        assert!(validate_session_id(&"a".repeat(81)).is_err());
    }

    #[test]
    fn validates_container_prefix() {
        assert!(validate_container_name("hermes-web-1").is_ok());
        assert!(validate_container_name("hermes-").is_ok());
        assert!(validate_container_name("postgres").is_err());
        assert!(validate_container_name("Hermes-web").is_err());
        assert!(validate_container_name("hermes-x\n--help").is_err());
    }

    #[test]
    fn shell_quotes_hermes_paths() {
        assert_eq!(
            shell_quote("/home/malo/.local/bin/hermes"),
            "/home/malo/.local/bin/hermes"
        );
        assert_eq!(
            shell_quote("/home/malo/my bin/hermes"),
            "'/home/malo/my bin/hermes'"
        );
        assert_eq!(shell_quote("/tmp/it's/hermes"), "'/tmp/it'\\''s/hermes'");
    }

    #[test]
    fn hermes_launch_runs_resolved_path_in_wsl_bash() {
        let spec = build_hermes_launch("/home/malo/.local/bin/hermes", "tok-1", None).unwrap();
        assert_eq!(spec.program, "wsl.exe");
        assert_eq!(
            spec.args,
            vec![
                "--cd",
                "~",
                "-e",
                "env",
                "HERMES_TERMINAL_SESSION=tok-1",
                "TERM=xterm-256color",
                "COLORTERM=truecolor",
                "bash",
                "-i",
            ]
        );
        assert_eq!(
            spec.initial_input.as_deref(),
            Some("/home/malo/.local/bin/hermes\n")
        );
        assert_eq!(spec.meta.token, "tok-1");
    }

    #[test]
    fn hermes_launch_quotes_paths_and_resumes_by_id() {
        let spec = build_hermes_launch(
            "/home/malo/my bin/hermes",
            "tok-2",
            Some("20260102_101010_abcd"),
        )
        .unwrap();
        assert_eq!(
            spec.initial_input.as_deref(),
            Some("'/home/malo/my bin/hermes' --resume 20260102_101010_abcd\n")
        );

        assert!(build_hermes_launch("/usr/bin/hermes", "tok", Some("")).is_err());
        assert!(build_hermes_launch("/usr/bin/hermes", "tok", Some("with space")).is_err());
        assert!(build_hermes_launch("/usr/bin/hermes", "tok", Some("id\nrm -rf /")).is_err());
        assert!(build_hermes_launch("/usr/bin/hermes", "tok", Some(&"a".repeat(81))).is_err());
    }

    #[test]
    fn bash_launch_is_plain_without_command() {
        let spec = build_bash_launch("tok-3", None).unwrap();
        assert_eq!(spec.program, "wsl.exe");
        assert!(spec.initial_input.is_none());
        assert_eq!(spec.meta.token, "tok-3");
        assert!(spec.meta.container.is_none());
    }

    #[test]
    fn bash_launch_pretypes_and_validates_commands() {
        let spec = build_bash_launch(
            "tok-4",
            Some("  vim ~/.config/hermes-terminal/config.json  "),
        )
        .unwrap();
        assert_eq!(
            spec.initial_input.as_deref(),
            Some("vim ~/.config/hermes-terminal/config.json\n")
        );

        assert!(build_bash_launch("tok", Some("   ")).is_err());
        assert!(build_bash_launch("tok", Some("vim a\nvim b")).is_err());
        assert!(build_bash_launch("tok", Some("vim a\u{0007}")).is_err());
        assert!(build_bash_launch("tok", Some(&"x".repeat(501))).is_err());
    }

    #[test]
    fn container_launch_uses_detected_docker_cli() {
        let via_wsl =
            build_container_launch("hermes-web-1", DockerCli::Wsl, "tok-5").unwrap();
        assert_eq!(via_wsl.program, "wsl.exe");
        let args = via_wsl.args.join(" ");
        assert!(args.starts_with("-e env HERMES_TERMINAL_SESSION=tok-5 TERM=xterm-256color COLORTERM=truecolor docker exec -it -w /"));
        assert!(args.contains("-e HERMES_TERMINAL_SESSION=tok-5 -e TERM=xterm-256color -e COLORTERM=truecolor hermes-web-1 bash -i"));
        assert!(via_wsl.initial_input.is_none());
        assert_eq!(via_wsl.meta.container.as_deref(), Some("hermes-web-1"));
        assert_eq!(via_wsl.meta.docker, Some(DockerCli::Wsl));

        let via_host =
            build_container_launch("hermes-web-1", DockerCli::WindowsHost, "tok-5").unwrap();
        assert_eq!(via_host.program, "docker.exe");
        assert_eq!(via_host.args[0], "exec");
        assert_eq!(via_host.meta.docker, Some(DockerCli::WindowsHost));
    }

    #[test]
    fn container_launch_rejects_other_containers() {
        assert!(build_container_launch("postgres", DockerCli::Wsl, "tok").is_err());
        assert!(build_container_launch("hermes-x\n--help", DockerCli::Wsl, "tok").is_err());
    }
}
