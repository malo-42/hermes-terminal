use std::time::Duration;

use crate::environment::{self, DockerCli};

/// Embedded Bash cleanup routine. It receives the session token as `$1`,
/// finds processes whose environment carries `HERMES_TERMINAL_SESSION=<token>`
/// (and all their descendants), sends TERM, then KILL after a short grace.
pub const CLEANUP_SCRIPT: &str = include_str!("cleanup_session.sh");

const CLEANUP_TIMEOUT: Duration = Duration::from_secs(8);

fn log_failure(scope: &str, token: &str, detail: String) {
    // The app is usually built as a GUI subsystem binary, so this is mostly
    // useful in debug builds and when launched from a terminal.
    eprintln!("[hermes-terminal] {scope} cleanup incomplete (session {token}): {detail}");
}

fn wsl_cleanup_args<'a>(token: &'a str) -> [&'a str; 6] {
    [
        "-e",
        "bash",
        "-c",
        CLEANUP_SCRIPT,
        "hermes-terminal-cleanup",
        token,
    ]
}

fn docker_cleanup_args<'a>(container: &'a str, token: &'a str) -> [&'a str; 7] {
    [
        "exec",
        container,
        "bash",
        "-c",
        CLEANUP_SCRIPT,
        "hermes-terminal-cleanup",
        token,
    ]
}

/// Kills every process in the default WSL distro that belongs to the session.
pub fn cleanup_wsl_processes(token: &str) {
    let args = wsl_cleanup_args(token);

    match environment::run_wsl(&args, CLEANUP_TIMEOUT) {
        Ok(output) if output.success() => {}
        Ok(output) if output.timed_out => log_failure(
            "WSL",
            token,
            format!("timed out after {} s", CLEANUP_TIMEOUT.as_secs()),
        ),
        Ok(output) => log_failure(
            "WSL",
            token,
            format!("exit code {:?}, {}", output.status, output.stderr_summary()),
        ),
        Err(error) => log_failure("WSL", token, error),
    }
}

/// Kills every process inside the container that belongs to the session.
pub fn cleanup_container_processes(cli: DockerCli, container: &str, token: &str) {
    let args = docker_cleanup_args(container, token);

    match environment::run_docker(cli, &args, CLEANUP_TIMEOUT) {
        Ok(output) if output.success() => {}
        Ok(output) if output.timed_out => log_failure(
            "container",
            token,
            format!(
                "timed out after {} s for \"{container}\"",
                CLEANUP_TIMEOUT.as_secs()
            ),
        ),
        Ok(output) => {
            // A stopped/removed container cannot host orphans anymore; only
            // log when the daemon answered with an actual failure.
            if output.status.is_some() {
                log_failure(
                    "container",
                    token,
                    format!(
                        "exit code {:?} for \"{container}\", {}",
                        output.status,
                        output.stderr_summary()
                    ),
                );
            }
        }
        Err(error) => log_failure("container", token, format!("\"{container}\": {error}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wsl_cleanup_passes_the_session_token_as_script_argument() {
        let args = wsl_cleanup_args("hermes-terminal-abc");
        assert_eq!(args[0], "-e");
        assert_eq!(args[1], "bash");
        assert_eq!(args[2], "-c");
        assert!(args[3].contains("HERMES_TERMINAL_SESSION"));
        assert_eq!(args[4], "hermes-terminal-cleanup");
        assert_eq!(args[5], "hermes-terminal-abc");
    }

    #[test]
    fn docker_cleanup_targets_the_container_before_the_script() {
        let args = docker_cleanup_args("hermes-web-1", "tok");
        assert_eq!(args[0], "exec");
        assert_eq!(args[1], "hermes-web-1");
        assert_eq!(args[2], "bash");
        assert_eq!(args[3], "-c");
        assert_eq!(args[5], "hermes-terminal-cleanup");
        assert_eq!(args[6], "tok");
    }

    #[test]
    fn cleanup_script_scopes_kills_to_the_token_tree() {
        assert!(CLEANUP_SCRIPT.contains("HERMES_TERMINAL_SESSION"));
        assert!(CLEANUP_SCRIPT.contains("signal_all TERM"));
        assert!(CLEANUP_SCRIPT.contains("signal_all KILL"));
        assert!(CLEANUP_SCRIPT.contains("kill -s"));
    }
}
