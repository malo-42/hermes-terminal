use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::environment;

const CONVERSATIONS_TIMEOUT: Duration = Duration::from_secs(12);

#[derive(Debug, Clone, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub id: String,
    pub title: String,
    pub source: String,
    /// Unix epoch seconds of the last message, or 0 when unknown.
    pub last_active: f64,
    pub message_count: i64,
}

/// Read-only snapshot of the Hermes state database (`~/.hermes/state.db`).
/// It inspects the table columns at runtime so older and newer schemas both
/// work, and hides automated/empty/archived rows the way `hermes sessions
/// list` does. Prints a JSON array on stdout; never writes to the database.
pub const CONVERSATIONS_SCRIPT: &str = r#"
import json, os, sqlite3, sys

try:
    limit = max(1, min(int(sys.argv[1]), 100))
except Exception:
    limit = 10

home = os.environ.get("HERMES_HOME") or os.path.join(os.path.expanduser("~"), ".hermes")
db = os.path.join(home, "state.db")
if not os.path.isfile(db):
    print("[]")
    raise SystemExit(0)

automated = ("cron", "webhook", "push", "kanban", "tool", "oneshot", "subagent")

try:
    con = sqlite3.connect("file:" + db + "?mode=ro", uri=True, timeout=2)
    con.row_factory = sqlite3.Row
    cols = {row[1] for row in con.execute("PRAGMA table_info(sessions)")}
    if "id" not in cols:
        print("[]")
        raise SystemExit(0)

    where = []
    params = []
    if "source" in cols:
        marks = ",".join("?" for _ in automated)
        where.append("COALESCE(source, '') NOT IN (%s)" % marks)
        params.extend(automated)
    if "archived" in cols:
        where.append("COALESCE(archived, 0) = 0")
    if "hidden" in cols:
        where.append("COALESCE(hidden, 0) = 0")
    if "message_count" in cols:
        where.append("COALESCE(message_count, 0) > 0")

    if "last_activity_at" in cols and "started_at" in cols:
        last_expr = "COALESCE(last_activity_at, started_at)"
    elif "last_activity_at" in cols:
        last_expr = "last_activity_at"
    elif "started_at" in cols:
        last_expr = "started_at"
    else:
        last_expr = "0"

    select = [
        "id",
        "title" if "title" in cols else "NULL",
        "source" if "source" in cols else "'cli'",
        last_expr + " AS last_active",
        "message_count" if "message_count" in cols else "0",
    ]
    sql = "SELECT " + ", ".join(select) + " FROM sessions"
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += " ORDER BY last_active DESC, id DESC LIMIT ?"
    params.append(limit)

    rows = con.execute(sql, params).fetchall()
    out = []
    for row in rows:
        if not row[0]:
            continue
        out.append({
            "id": str(row[0]),
            "title": str(row[1] or ""),
            "source": str(row[2] or ""),
            "lastActive": float(row[3] or 0),
            "messageCount": int(row[4] or 0),
        })
    print(json.dumps(out, ensure_ascii=False))
except Exception as exc:
    print("[]")
    sys.stderr.write(str(exc))
"#;

pub fn parse_conversations(json: &str) -> Result<Vec<Conversation>, String> {
    let trimmed = json.trim();
    if trimmed.is_empty() {
        return Ok(Vec::new());
    }
    serde_json::from_str(trimmed).map_err(|error| format!("Unexpected conversation list: {error}"))
}

pub fn list_conversations(limit: u16) -> Result<Vec<Conversation>, String> {
    let clamped = limit.clamp(1, 100);
    let limit_arg = clamped.to_string();
    let output = environment::run_wsl(
        &[
            "-e",
            "python3",
            "-c",
            CONVERSATIONS_SCRIPT,
            "hermes-terminal-conversations",
            &limit_arg,
        ],
        CONVERSATIONS_TIMEOUT,
    )
    .map_err(|error| format!("Could not list Hermes conversations: {error}"))?;

    if output.timed_out {
        return Err(format!(
            "Listing Hermes conversations timed out after {} s.",
            CONVERSATIONS_TIMEOUT.as_secs()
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
        return Err(format!("Could not list Hermes conversations: {summary}"));
    }

    let conversations = parse_conversations(&output.stdout)?;
    Ok(conversations.into_iter().take(clamped as usize).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_python_json_output() {
        let json = r#"[
            {"id": "20260102_101010_abcd", "title": "Plan Q2", "source": "cli",
             "lastActive": 1767320000.5, "messageCount": 12},
            {"id": "20260101_090000_efgh", "title": "", "source": "local",
             "lastActive": 0, "messageCount": 1}
        ]"#;
        let list = parse_conversations(json).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].id, "20260102_101010_abcd");
        assert_eq!(list[0].title, "Plan Q2");
        assert_eq!(list[0].last_active, 1767320000.5);
        assert_eq!(list[1].message_count, 1);
    }

    #[test]
    fn empty_output_is_an_empty_list() {
        assert!(parse_conversations("").unwrap().is_empty());
        assert!(parse_conversations("[]").unwrap().is_empty());
    }

    #[test]
    fn rejects_unexpected_output() {
        assert!(parse_conversations("not json").is_err());
        assert!(parse_conversations("{}").is_err());
    }
}
