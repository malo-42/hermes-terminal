# Hermes Terminal

A Windows terminal for WSL in a single window: tabs for Hermes, Bash, and Docker
containers. WSL stays the engine; Tauri 2 + xterm.js + ConPTY provide the UI.

![Hermes Terminal](docs/screenshot.png)

## Install

Prebuilt: download `*_x64-setup.exe` from the repository's Releases page and
run it.

Or install the portable executable with Desktop and Start menu shortcuts, from
the repo root (copy `src-tauri\target\release\hermes-terminal.exe` into
`release-windows\` first, or take `hermes-terminal.exe` from a release):

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-shortcut.ps1
```

## Build and run

Requirements: Windows 10/11 x64, WSL 2 with a working default distribution,
Hermes installed in WSL and discoverable by `bash -lic 'type -P hermes'`
(an executable in `PATH`, not an alias), WebView2, Node.js LTS, Rust stable
with the MSVC target and Visual Studio Build Tools. Docker Desktop with WSL
integration is optional (container tabs).

From the WSL home (`~/hermes-terminal`):

```bash
cd ~/hermes-terminal
npm install
npm run build
npm run tauri dev                  # dev window
npm run tauri build                # release exe + NSIS installer

# One-shot: preflight, install, tests, build, launch
powershell.exe -ExecutionPolicy Bypass -File scripts/build-test-run.ps1
```

Or from Windows PowerShell at the repo root:

```powershell
npm install
npm run build
npm run tauri dev
npm run tauri build
powershell -ExecutionPolicy Bypass -File .\scripts\preflight.ps1
powershell -ExecutionPolicy Bypass -File .\scripts\build-test-run.ps1
```

Outputs: `src-tauri\target\release\hermes-terminal.exe` and the installer in
`src-tauri\target\release\bundle\nsis\`.

## Update

Install the WSL command once, from the repo:

```bash
bash scripts/install-cli.sh
```

Then, from any Bash tab in the app (or any WSL shell):

```bash
hermes-terminal update     # sync the clone from the sandbox, push, reinstall and restart
hermes-terminal restart
hermes-terminal path
```

`update` pulls from the sandbox workspace when it exists, copies
`release-windows/hermes-terminal.exe`, pushes `main` to GitHub, then replaces the
installed executable (`%LOCALAPPDATA%\Programs\Hermes Terminal`) and relaunches
the app. The app closes and restarts, so other tabs are closed.

## Usage

A Bash tab opens on launch. `+` opens another terminal (Bash) tab directly; the
three-bar button next to it opens the tab-type menu (Hermes / Bash / Container).
While the menu is open, `1`/`2`/`3` pick an entry and `Esc` closes it. A
container tab opens the only running `hermes-*` container, or shows a picker
when several are running.

Open tabs are restored on the next launch (kind, title, resumed conversation
and vim tabs), without keeping the old shells alive.

### Left sidebar

Toggle it with the first title-bar button or `Ctrl+Shift+B` (its state is
remembered). It stays usable whatever the active tab is (Hermes, Bash or
Container) and contains, from top to bottom:

- **Notes** — `+` creates a Markdown note in
  `~/.config/hermes-terminal/notes/<slug>.md` (from a title, e.g. `Plan Q2` →
  `plan-q2.md`). Clicking a note opens a rendered preview; **Edit in vim** opens
  a Bash tab running `vim` on that file. Raw HTML in notes is escaped.
- **Config** — clicking `config.json` opens (or focuses) a Bash tab running
  `vim ~/.config/hermes-terminal/config.json`.
- **Conversations** — the most recent Hermes conversations from
  `~/.hermes/state.db` (10 by default, see `maxConversations`). Clicking one
  resumes it in a new Hermes tab via `hermes --resume <id>`. The list refreshes
  when the window regains focus, when a tab closes, or via its refresh button.

Right-click inside a terminal for Copy / Paste / Select All / Find…, and press
`Ctrl+Shift+F` to search the active terminal's scrollback (Enter / Shift+Enter
for next / previous match, Esc to close).

### Config

`~/.config/hermes-terminal/config.json` is created with defaults on first
launch. Missing keys fall back to defaults; invalid JSON shows an error in the
sidebar and uses defaults. Changes apply when the window regains focus (or when
a config tab closes), no restart needed:

```json
{
  "fontSize": 15,
  "scrollback": 10000,
  "maxConversations": 10,
  "showReasoning": false
}
```

`showReasoning` mirrors Hermes' own `display.show_reasoning` setting (Hermes
has no per-launch override), so reasoning stays hidden by default and enabling
it here updates `~/.hermes/config.yaml` through `hermes config set`.

| Shortcut | Action |
|---|---|
| `Ctrl+Shift+1/2/3` | New Hermes / Bash / Container tab |
| `Ctrl+Shift+T` | New terminal tab (Bash), like `+` |
| `Ctrl+Shift+W` | Close the active tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Alt+1..9` | Go to tab n |
| `Ctrl+Shift+F` | Find in the active terminal |
| `Ctrl+Shift+B` | Toggle the sidebar |
| `Ctrl+C` | Copy when text is selected, otherwise send interrupt |
| `Ctrl+V` | Paste (bracketed paste aware) |

Digits are read from physical key codes, so shortcuts work on AZERTY. Tabs:
drag to reorder, double-click to rename, middle-click to close. Typing `hermes`
in a Bash tab switches its title and logo to Hermes, and back to Bash when
Hermes exits. Both tab logos are bundled in the repo: `src/assets/logo-hermes.png`
(Hermes mascot) and `src/assets/logo-bash.png` (the app icon).

## Tests

```bash
npm test                     # 45 unit tests
npx playwright install chromium
npx playwright test          # 22 E2E tests in Chromium with mocked Tauri IPC
```

## Project layout

- `src/main.ts` — app shell: tabs, panes, shortcuts, modals, orchestration.
- `src/backend.ts` — typed wrappers around Tauri commands and events.
- `src/sidebar.ts` — Notes / Config / Conversations sidebar.
- `src/search.ts` — terminal find bar wired to `@xterm/addon-search`.
- `src/contextMenu.ts` — right-click terminal menu.
- `src/lib/` — pure helpers with unit tests: `config`, `persistedTabs`,
  `shortcuts`, `markdown`, `time`, `tabOrder`, `tabTitle`, `base64`,
  `wheelScroll`.
- `src-tauri/src/` — Rust side: `sessions` (PTYs + launch builders),
  `environment` (WSL/Docker probing), `config`, `conversations`, `notes`,
  `cleanup`, exposed through `lib.rs`.
- `src/e2e-harness.ts` and `e2e/` — mocked Tauri IPC and Playwright specs.

## Status

Verified in a Linux sandbox: unit tests, E2E tests, `npm run build`, and
`cargo xwin check --target x86_64-pc-windows-msvc`. Not verified there: an
interactive Windows run, real WSL/Hermes/Docker sessions, and the GitHub
Actions workflows (CI on push/PR; Release on `v*` tags, draft NSIS release).

Known limitations: a forced kill (Task Manager) skips session cleanup; restored
tabs reopen fresh shells (the old processes are not kept alive); `hermes` must
be an executable in `PATH`, not a shell alias or function.

## License

MIT
