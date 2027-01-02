use std::time::Duration;

use serde::Serialize;

use crate::environment;

const NOTES_TIMEOUT: Duration = Duration::from_secs(10);
const MAX_NOTE_TITLE: usize = 80;
const MAX_NOTE_SLUG: usize = 60;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct NoteInfo {
    /// File name inside `~/.config/hermes-terminal/notes`, including `.md`.
    pub name: String,
}

const LIST_SCRIPT: &str = r#"dir="$HOME/.config/hermes-terminal/notes"
mkdir -p "$dir" || exit 1
find "$dir" -maxdepth 1 -type f -name '*.md' -printf '%T@ %f\n' 2>/dev/null | sort -rn | cut -d' ' -f2-"#;

const CREATE_SCRIPT: &str = r#"dir="$HOME/.config/hermes-terminal/notes"
mkdir -p "$dir" || exit 1
base="$1"
name="$base.md"
n=2
while [ -e "$dir/$name" ]; do
  name="$base-$n.md"
  n=$((n + 1))
done
printf '# %s\n\n' "$2" > "$dir/$name" || exit 1
printf '%s\n' "$name""#;

const READ_SCRIPT: &str = r#"cat "$HOME/.config/hermes-terminal/notes/$1""#;

/// True when `name` is a plain `<something>.md` file name with no path
/// separators or control characters.
pub fn is_valid_note_name(name: &str) -> bool {
    let stem = match name.strip_suffix(".md") {
        Some(stem) => stem,
        None => return false,
    };
    !stem.is_empty()
        && stem.len() <= 120
        && !stem.starts_with('.')
        && stem
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || " ._-".contains(character))
}

/// Turns a note title into a safe lowercase file stem. Accented letters are
/// folded to ASCII, everything else collapses to `-`.
pub fn slugify(title: &str) -> String {
    let mut slug = String::new();
    let mut last_dash = false;

    for character in title.chars() {
        let folded = match character {
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' => 'a',
            'ç' => 'c',
            'è' | 'é' | 'ê' | 'ë' => 'e',
            'ì' | 'í' | 'î' | 'ï' => 'i',
            'ñ' => 'n',
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' => 'o',
            'ù' | 'ú' | 'û' | 'ü' => 'u',
            'ý' | 'ÿ' => 'y',
            'œ' => 'o',
            'æ' => 'a',
            other => other.to_ascii_lowercase(),
        };
        if folded.is_ascii_alphanumeric() {
            slug.push(folded);
            last_dash = false;
        } else if !last_dash && !slug.is_empty() {
            slug.push('-');
            last_dash = true;
        }
    }

    let trimmed = slug.trim_matches('-');
    let limited: String = trimmed.chars().take(MAX_NOTE_SLUG).collect();
    let limited = limited.trim_end_matches('-').to_string();
    if limited.is_empty() {
        "note".to_string()
    } else {
        limited
    }
}

fn clean_title(title: &str) -> Result<String, String> {
    let compact = title.split_whitespace().collect::<Vec<_>>().join(" ");
    if compact.is_empty() {
        return Err("Note name is required.".into());
    }
    if compact.chars().count() > MAX_NOTE_TITLE {
        return Err(format!(
            "Note name must be at most {MAX_NOTE_TITLE} characters."
        ));
    }
    if compact.chars().any(char::is_control) {
        return Err("Note name contains invalid characters.".into());
    }
    Ok(compact)
}

pub fn parse_note_listing(output: &str) -> Vec<NoteInfo> {
    output
        .lines()
        .map(str::trim)
        .filter(|name| is_valid_note_name(name))
        .map(|name| NoteInfo {
            name: name.to_string(),
        })
        .collect()
}

pub fn list_notes() -> Result<Vec<NoteInfo>, String> {
    let output = environment::run_wsl(
        &["-e", "bash", "-c", LIST_SCRIPT, "hermes-terminal-notes"],
        NOTES_TIMEOUT,
    )
    .map_err(|error| format!("Could not list notes: {error}"))?;

    if output.timed_out {
        return Err(format!(
            "Listing notes timed out after {} s.",
            NOTES_TIMEOUT.as_secs()
        ));
    }
    if !output.success() {
        let detail = output.stderr_summary();
        return Err(if detail.is_empty() {
            "Could not list notes.".to_string()
        } else {
            format!("Could not list notes: {detail}")
        });
    }

    Ok(parse_note_listing(&output.stdout))
}

pub fn create_note(title: &str) -> Result<NoteInfo, String> {
    let title = clean_title(title)?;
    let slug = slugify(&title);

    let output = environment::run_wsl(
        &[
            "-e",
            "bash",
            "-c",
            CREATE_SCRIPT,
            "hermes-terminal-notes",
            &slug,
            &title,
        ],
        NOTES_TIMEOUT,
    )
    .map_err(|error| format!("Could not create the note: {error}"))?;

    if output.timed_out {
        return Err(format!(
            "Creating the note timed out after {} s.",
            NOTES_TIMEOUT.as_secs()
        ));
    }
    if !output.success() {
        let detail = output.stderr_summary();
        return Err(if detail.is_empty() {
            "Could not create the note.".to_string()
        } else {
            format!("Could not create the note: {detail}")
        });
    }

    let name = output
        .stdout
        .lines()
        .map(str::trim)
        .rev()
        .find(|line| is_valid_note_name(line))
        .ok_or_else(|| "The note was created but its file name could not be read.".to_string())?;

    Ok(NoteInfo {
        name: name.to_string(),
    })
}

pub fn read_note(name: &str) -> Result<String, String> {
    if !is_valid_note_name(name) {
        return Err("Invalid note name.".into());
    }

    let output = environment::run_wsl(
        &["-e", "bash", "-c", READ_SCRIPT, "hermes-terminal-notes", name],
        NOTES_TIMEOUT,
    )
    .map_err(|error| format!("Could not read the note: {error}"))?;

    if output.timed_out {
        return Err(format!(
            "Reading the note timed out after {} s.",
            NOTES_TIMEOUT.as_secs()
        ));
    }
    if !output.success() {
        let detail = output.stderr_summary();
        return Err(if detail.is_empty() {
            format!("Could not read note \"{name}\".")
        } else {
            format!("Could not read note \"{name}\": {detail}")
        });
    }

    Ok(output.stdout)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_note_file_names() {
        assert!(is_valid_note_name("plan.md"));
        assert!(is_valid_note_name("my-plan 2.md"));
        assert!(!is_valid_note_name("plan.txt"));
        assert!(!is_valid_note_name("../plan.md"));
        assert!(!is_valid_note_name("dir/plan.md"));
        assert!(!is_valid_note_name(".hidden.md"));
        assert!(!is_valid_note_name(".md"));
        assert!(!is_valid_note_name("plan\n.md"));
    }

    #[test]
    fn slugifies_titles() {
        assert_eq!(slugify("Plan Q2 — Hermes Terminal!"), "plan-q2-hermes-terminal");
        assert_eq!(slugify("  Idées d'été  "), "idees-d-ete");
        assert_eq!(slugify("???"), "note");
        assert_eq!(
            slugify(&"a".repeat(100)),
            "a".repeat(MAX_NOTE_SLUG)
        );
    }

    #[test]
    fn cleans_titles() {
        assert_eq!(clean_title("  My   plan ").unwrap(), "My plan");
        assert!(clean_title("   ").is_err());
        assert!(clean_title(&"a".repeat(MAX_NOTE_TITLE + 1)).is_err());
        assert!(clean_title("bad\u{0007}title").is_err());
    }

    #[test]
    fn parses_listing_and_drops_unsafe_names() {
        let listing = "plan.md\nmy notes.md\n../evil.md\nsub/note.md\n.bad.md\nother.txt\n";
        let notes = parse_note_listing(listing);
        assert_eq!(
            notes,
            vec![
                NoteInfo {
                    name: "plan.md".into()
                },
                NoteInfo {
                    name: "my notes.md".into()
                }
            ]
        );
    }
}
