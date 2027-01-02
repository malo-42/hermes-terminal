use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::environment;

const CONFIG_TIMEOUT: Duration = Duration::from_secs(10);
const REASONING_SYNC_TIMEOUT: Duration = Duration::from_secs(25);

/// User-editable settings, stored in `~/.config/hermes-terminal/config.json`
/// inside the default WSL distribution.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppConfig {
    pub font_size: u16,
    pub scrollback: u32,
    pub max_conversations: u16,
    pub show_reasoning: bool,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            font_size: 15,
            scrollback: 10_000,
            max_conversations: 10,
            show_reasoning: false,
        }
    }
}

impl AppConfig {
    pub fn clamped(self) -> Self {
        Self {
            font_size: self.font_size.clamp(8, 40),
            scrollback: self.scrollback.clamp(100, 200_000),
            max_conversations: self.max_conversations.clamp(1, 100),
            show_reasoning: self.show_reasoning,
        }
    }
}

/// Creates the config file with defaults on first launch, then prints it.
const ENSURE_CONFIG_SCRIPT: &str = r#"dir="$HOME/.config/hermes-terminal"
if [ ! -f "$dir/config.json" ]; then
  mkdir -p "$dir" || exit 1
  printf '%s\n' "$1" > "$dir/config.json" || exit 1
fi
cat "$dir/config.json""#;

pub fn default_config_json() -> String {
    serde_json::to_string_pretty(&AppConfig::default())
        .map(|json| format!("{json}\n"))
        .unwrap_or_else(|_| "{}\n".to_string())
}

/// Parses a config file. Missing keys fall back to their defaults so a partial
/// file edited by hand stays valid; a key with the wrong type is an error.
pub fn parse_config(raw: &str) -> Result<AppConfig, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(AppConfig::default());
    }
    let value: serde_json::Value = serde_json::from_str(trimmed)
        .map_err(|error| format!("config.json is not valid JSON: {error}"))?;
    let object = value
        .as_object()
        .ok_or_else(|| "config.json must contain a JSON object.".to_string())?;

    let defaults = AppConfig::default();
    let mut config = defaults;

    if let Some(field) = object.get("fontSize") {
        config.font_size = read_uint(field, "fontSize")?.min(u16::MAX as u32) as u16;
    }
    if let Some(field) = object.get("scrollback") {
        config.scrollback = read_uint(field, "scrollback")?;
    }
    if let Some(field) = object.get("maxConversations") {
        config.max_conversations = read_uint(field, "maxConversations")?.min(u16::MAX as u32) as u16;
    }
    if let Some(field) = object.get("showReasoning") {
        config.show_reasoning = field.as_bool().ok_or_else(|| {
            "config.json: \"showReasoning\" must be true or false.".to_string()
        })?;
    }

    Ok(config.clamped())
}

fn read_uint(value: &serde_json::Value, name: &str) -> Result<u32, String> {
    let number = value
        .as_f64()
        .filter(|number| number.is_finite() && *number >= 0.0 && *number <= u32::MAX as f64);
    let Some(number) = number else {
        return Err(format!(
            "config.json: \"{name}\" must be a non-negative number."
        ));
    };
    Ok(number.trunc() as u32)
}

pub fn load_config() -> Result<AppConfig, String> {
    let defaults = default_config_json();
    let output = environment::run_wsl(
        &[
            "-e",
            "bash",
            "-c",
            ENSURE_CONFIG_SCRIPT,
            "hermes-terminal-config",
            &defaults,
        ],
        CONFIG_TIMEOUT,
    )
    .map_err(|error| format!("Could not read the config file in WSL: {error}"))?;

    if output.timed_out {
        return Err(format!(
            "Reading the config file timed out after {} s.",
            CONFIG_TIMEOUT.as_secs()
        ));
    }
    if !output.success() {
        let detail = output.stderr_summary();
        return Err(if detail.is_empty() {
            "Could not read ~/.config/hermes-terminal/config.json.".to_string()
        } else {
            format!("Could not read ~/.config/hermes-terminal/config.json: {detail}")
        });
    }

    parse_config(&output.stdout)
}

/// Mirrors `showReasoning` into Hermes' own `display.show_reasoning` setting
/// (Hermes has no per-launch override for it). Failures are returned so the
/// caller can log them without blocking the app.
pub fn sync_reasoning(enabled: bool) -> Result<(), String> {
    let hermes_path = environment::resolve_hermes_path()?;
    let value = if enabled { "true" } else { "false" };
    let output = environment::run_wsl(
        &[
            "-e",
            &hermes_path,
            "config",
            "set",
            "display.show_reasoning",
            value,
        ],
        REASONING_SYNC_TIMEOUT,
    )
    .map_err(|error| format!("Could not run Hermes to update show_reasoning: {error}"))?;

    if output.timed_out {
        return Err(format!(
            "Updating Hermes show_reasoning timed out after {} s.",
            REASONING_SYNC_TIMEOUT.as_secs()
        ));
    }
    if !output.success() {
        let detail = output.stderr_summary();
        let stdout = output.stdout.trim();
        let summary = if !detail.is_empty() {
            detail
        } else if !stdout.is_empty() {
            stdout.chars().take(320).collect()
        } else {
            format!("exit code {:?}", output.status)
        };
        return Err(format!(
            "Hermes refused to set display.show_reasoning {value}: {summary}"
        ));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn defaults_disable_reasoning_and_keep_ten_conversations() {
        let config = AppConfig::default();
        assert_eq!(config.font_size, 15);
        assert_eq!(config.scrollback, 10_000);
        assert_eq!(config.max_conversations, 10);
        assert!(!config.show_reasoning);
    }

    #[test]
    fn parses_partial_config_with_defaults() {
        let config = parse_config(r#"{"fontSize": 18, "showReasoning": true}"#).unwrap();
        assert_eq!(config.font_size, 18);
        assert_eq!(config.scrollback, 10_000);
        assert_eq!(config.max_conversations, 10);
        assert!(config.show_reasoning);
    }

    #[test]
    fn clamps_out_of_range_values() {
        let config = parse_config(
            r#"{"fontSize": 200, "scrollback": 1, "maxConversations": 0, "showReasoning": false}"#,
        )
        .unwrap();
        assert_eq!(config.font_size, 40);
        assert_eq!(config.scrollback, 100);
        assert_eq!(config.max_conversations, 1);
    }

    #[test]
    fn rejects_bad_json_and_bad_types() {
        assert!(parse_config("{not json").is_err());
        assert!(parse_config("[]").is_err());
        assert!(parse_config(r#"{"fontSize": "big"}"#).is_err());
        assert!(parse_config(r#"{"maxConversations": -3}"#).is_err());
        assert!(parse_config(r#"{"showReasoning": "yes"}"#).is_err());
    }

    #[test]
    fn empty_config_uses_defaults() {
        assert_eq!(parse_config("  \n").unwrap(), AppConfig::default());
    }

    #[test]
    fn default_json_round_trips() {
        let parsed: AppConfig = serde_json::from_str(&default_config_json()).unwrap();
        assert_eq!(parsed, AppConfig::default());
    }
}
