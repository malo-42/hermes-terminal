use std::io::Read;
use std::process::{Command, Stdio};
use std::time::Duration;

use wait_timeout::ChildExt;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const DOCKER_PROBE_TIMEOUT: Duration = Duration::from_secs(10);
const DOCKER_LIST_TIMEOUT: Duration = Duration::from_secs(12);
const HERMES_PROBE_TIMEOUT: Duration = Duration::from_secs(20);
const WSL_START_TIMEOUT: Duration = Duration::from_secs(20);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DockerCli {
    /// `docker` inside the default WSL distribution (Docker Desktop WSL
    /// integration or Docker Engine installed in the distro).
    Wsl,
    /// `docker.exe` on Windows (Docker Desktop without WSL CLI integration).
    WindowsHost,
}

impl DockerCli {
    fn label(self) -> &'static str {
        match self {
            DockerCli::Wsl => "docker in WSL",
            DockerCli::WindowsHost => "docker.exe (Windows)",
        }
    }
}

#[derive(Debug, Default)]
pub struct CmdOutput {
    pub status: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
}

impl CmdOutput {
    pub fn success(&self) -> bool {
        !self.timed_out && self.status == Some(0)
    }

    pub fn stderr_summary(&self) -> String {
        let summary = self
            .stderr
            .lines()
            .map(str::trim)
            .find(|line| !line.is_empty())
            .unwrap_or("");
        truncate_chars(summary, 320)
    }
}

fn truncate_chars(value: &str, max: usize) -> String {
    if value.chars().count() <= max {
        return value.to_string();
    }
    let mut truncated: String = value.chars().take(max).collect();
    truncated.push('…');
    truncated
}

/// Decodes output from `wsl.exe`, whose own messages (and `--list` output) are
/// UTF-16LE, while commands relayed from Linux are usually UTF-8.
pub fn decode_text(bytes: &[u8]) -> String {
    if bytes.is_empty() {
        return String::new();
    }

    let sample = &bytes[..bytes.len().min(512)];
    let nul_count = sample.iter().filter(|&&byte| byte == 0).count();
    let looks_utf16 =
        bytes.starts_with(&[0xFF, 0xFE]) || (sample.len() >= 4 && nul_count * 4 > sample.len());

    if looks_utf16 {
        let units: Vec<u16> = bytes
            .chunks_exact(2)
            .map(|chunk| u16::from_le_bytes([chunk[0], chunk[1]]))
            .collect();
        String::from_utf16_lossy(&units)
            .trim_start_matches('\u{feff}')
            .to_string()
    } else {
        String::from_utf8_lossy(bytes)
            .trim_start_matches('\u{feff}')
            .to_string()
    }
}

fn run_capture(program: &str, args: &[&str], timeout: Duration) -> Result<CmdOutput, String> {
    let mut command = Command::new(program);
    command
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // Probes are short-lived console programs started from a GUI app;
        // CREATE_NO_WINDOW avoids flashing a console for each one.
        command.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = command.spawn().map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            format!(
                "Failed to start \"{program}\": program not found. \
                 Make sure it is installed and available in PATH."
            )
        } else {
            format!("Failed to start \"{program}\": {error}")
        }
    })?;

    let status = child
        .wait_timeout(timeout)
        .map_err(|error| format!("Error while waiting for \"{program}\": {error}"))?;

    if status.is_none() {
        let _ = child.kill();
        let _ = child.wait();
        return Ok(CmdOutput {
            timed_out: true,
            ..CmdOutput::default()
        });
    }

    // Our probes emit tiny outputs, so reading after the child exited cannot
    // fill the pipe buffer and deadlock.
    let mut stdout = Vec::new();
    if let Some(mut pipe) = child.stdout.take() {
        let _ = pipe.read_to_end(&mut stdout);
    }
    let mut stderr = Vec::new();
    if let Some(mut pipe) = child.stderr.take() {
        let _ = pipe.read_to_end(&mut stderr);
    }

    Ok(CmdOutput {
        status: status.and_then(|value| value.code()),
        stdout: decode_text(&stdout),
        stderr: decode_text(&stderr),
        timed_out: false,
    })
}

pub fn run_wsl(args: &[&str], timeout: Duration) -> Result<CmdOutput, String> {
    run_capture("wsl.exe", args, timeout)
}

pub fn run_docker(cli: DockerCli, args: &[&str], timeout: Duration) -> Result<CmdOutput, String> {
    match cli {
        DockerCli::Wsl => {
            let mut full: Vec<&str> = Vec::with_capacity(args.len() + 2);
            full.push("-e");
            full.push("docker");
            full.extend_from_slice(args);
            run_wsl(&full, timeout)
        }
        DockerCli::WindowsHost => run_capture("docker.exe", args, timeout),
    }
}

fn parse_default_distro(output: &str) -> Option<String> {
    for line in output.lines() {
        let trimmed = line.trim_start();
        if let Some(rest) = trimmed.strip_prefix('*') {
            if let Some(name) = rest.split_whitespace().next() {
                if !name.is_empty() {
                    return Some(name.to_string());
                }
            }
        }
    }
    None
}

/// Name of the default WSL distribution, only used to make messages clearer.
pub fn default_distro_name() -> Option<String> {
    let output = run_wsl(&["--list", "--verbose"], Duration::from_secs(6)).ok()?;
    if !output.success() {
        return None;
    }
    parse_default_distro(&output.stdout)
}

pub fn distro_label() -> String {
    match default_distro_name() {
        Some(name) => format!("\"{name}\""),
        None => "default".to_string(),
    }
}

/// Starts the default distro once and reports a clear error if WSL itself is
/// unavailable, instead of letting a tab open and close silently.
pub fn ensure_wsl_default() -> Result<(), String> {
    let output = run_wsl(&["-e", "true"], WSL_START_TIMEOUT)
        .map_err(|error| format!("WSL is unavailable: {error}"))?;

    if output.timed_out {
        return Err(format!(
            "Starting the default WSL distribution timed out after {} s. \
             Check `wsl -l -v` in PowerShell.",
            WSL_START_TIMEOUT.as_secs()
        ));
    }

    if output.status != Some(0) {
        let detail = output.stderr_summary();
        let suffix = if detail.is_empty() {
            String::new()
        } else {
            format!(" Detail: {detail}")
        };
        return Err(format!(
            "Could not start the default WSL distribution ({}). \
             Check `wsl -l -v` and set a default distribution with `wsl --set-default <name>`.{}",
            distro_label(),
            suffix
        ));
    }

    Ok(())
}

/// Resolves `hermes` at launch time through the login/interactive bash
/// environment, without assuming any installation path.
pub fn resolve_hermes_path() -> Result<String, String> {
    ensure_wsl_default()?;

    let output = run_wsl(
        &["-e", "bash", "-lic", "type -P hermes"],
        HERMES_PROBE_TIMEOUT,
    )
    .map_err(|error| format!("Could not look up Hermes in WSL: {error}"))?;

    if output.timed_out {
        return Err(format!(
            "Looking up Hermes in WSL distribution {} timed out.",
            distro_label()
        ));
    }

    if let Some(path) = output
        .stdout
        .lines()
        .rev()
        .map(str::trim)
        .find(|line| line.starts_with('/'))
    {
        return Ok(path.to_string());
    }

    Err(format!(
        "Hermes was not found in WSL distribution {}. \
         The command `bash -lic 'type -P hermes'` returned no path. \
         Check that Hermes is installed and that the directory containing the \
         `hermes` executable is in PATH from ~/.bashrc or ~/.profile.",
        distro_label()
    ))
}

/// Detects whether Docker is reachable from WSL or via docker.exe on Windows.
pub fn detect_docker_cli() -> Result<DockerCli, String> {
    let mut details: Vec<String> = Vec::new();

    for cli in [DockerCli::Wsl, DockerCli::WindowsHost] {
        match run_docker(
            cli,
            &["version", "--format", "{{.Server.Version}}"],
            DOCKER_PROBE_TIMEOUT,
        ) {
            Ok(output) if output.success() && !output.stdout.trim().is_empty() => {
                return Ok(cli);
            }
            Ok(output) if output.timed_out => {
                details.push(format!("{}: timed out", cli.label()));
            }
            Ok(output) => {
                let detail = output.stderr_summary();
                if !detail.is_empty() {
                    details.push(format!("{} : {detail}", cli.label()));
                }
            }
            Err(error) => details.push(format!("{} : {error}", cli.label())),
        }
    }

    let suffix = if details.is_empty() {
        String::new()
    } else {
        format!("\n\nDetails:\n- {}", details.join("\n- "))
    };

    Err(format!(
        "Docker is not available. Check that Docker Desktop is running and that \
         WSL integration is enabled for distribution {}, or that `docker.exe` is \
         available in PATH.{}",
        distro_label(),
        suffix
    ))
}

fn filter_hermes_containers(output: &str) -> Vec<String> {
    let mut names: Vec<String> = output
        .lines()
        .map(str::trim)
        .filter(|line| line.starts_with("hermes-"))
        .map(str::to_string)
        .collect();
    names.sort();
    names.dedup();
    names
}

fn list_containers_with(cli: DockerCli) -> Result<Vec<String>, String> {
    let output = run_docker(cli, &["ps", "--format", "{{.Names}}"], DOCKER_LIST_TIMEOUT)
        .map_err(|error| format!("Could not list Docker containers: {error}"))?;

    if output.timed_out {
        return Err(format!(
            "Listing Docker containers timed out after {} s.",
            DOCKER_LIST_TIMEOUT.as_secs()
        ));
    }

    if output.status != Some(0) {
        let detail = output.stderr_summary();
        let suffix = if detail.is_empty() {
            String::new()
        } else {
            format!(": {detail}")
        };
        return Err(format!(
            "Could not list Docker containers{suffix}"
        ));
    }

    Ok(filter_hermes_containers(&output.stdout))
}

/// Active containers whose name starts with `hermes-`, sorted and deduplicated.
pub fn list_active_containers() -> Result<Vec<String>, String> {
    let cli = detect_docker_cli()?;
    list_containers_with(cli)
}

/// Verifies that a container chosen a moment ago is still active, so a stale
/// picker cannot open a tab that closes immediately.
pub fn ensure_container_active(cli: DockerCli, container: &str) -> Result<(), String> {
    if !container.starts_with("hermes-") || container.chars().any(char::is_control) {
        return Err("Invalid container name: the name must start with \"hermes-\".".into());
    }
    let names = list_containers_with(cli)?;
    if names.iter().any(|name| name == container) {
        Ok(())
    } else {
        Err(format!(
            "Container \"{container}\" is not running anymore. Choose \"Container\" again."
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_utf8_relayed_from_linux() {
        assert_eq!(
            decode_text(b"hermes-web-1\nhermes-db-1\r\n"),
            "hermes-web-1\nhermes-db-1\r\n"
        );
        assert_eq!(decode_text("héllo".as_bytes()), "héllo");
    }

    #[test]
    fn decodes_utf16le_from_wsl_exe() {
        let mut bytes = vec![0xFF, 0xFE];
        for unit in "Debian\n".encode_utf16() {
            bytes.extend_from_slice(&unit.to_le_bytes());
        }
        assert_eq!(decode_text(&bytes), "Debian\n");

        // Without BOM, NUL-heavy output is still recognized as UTF-16LE.
        let mut no_bom = Vec::new();
        for unit in "* Ubuntu   Running   2\n".encode_utf16() {
            no_bom.extend_from_slice(&unit.to_le_bytes());
        }
        assert_eq!(decode_text(&no_bom), "* Ubuntu   Running   2\n");
    }

    #[test]
    fn parses_default_distro_from_verbose_list() {
        let output = "  NAME            STATE           VERSION\n* Debian          Running         2\n  Ubuntu-24.04    Stopped         2\n";
        assert_eq!(parse_default_distro(output).as_deref(), Some("Debian"));
        assert_eq!(
            parse_default_distro("  NAME  STATE  VERSION\n  Debian  Running  2\n"),
            None
        );
        assert_eq!(parse_default_distro(""), None);
    }

    #[test]
    fn keeps_only_active_hermes_containers_sorted_and_unique() {
        let output = "hermes-web-1\npostgres\nhermes-db-1\nhermes-web-1\nhermes-\nHermes-upper\n";
        assert_eq!(
            filter_hermes_containers(output),
            vec!["hermes-", "hermes-db-1", "hermes-web-1"]
        );
    }

    #[test]
    fn truncates_long_stderr() {
        let long = "x".repeat(400);
        assert_eq!(truncate_chars(&long, 320).chars().count(), 321);
    }
}
