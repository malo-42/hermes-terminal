# Hermes Terminal

A Windows terminal for WSL in one window: Hermes, Bash and Docker container
tabs (Tauri 2 + xterm.js + ConPTY).

## Install

### Windows (app)

- Prebuilt: download `*_x64-setup.exe` from the Releases page and run it.
- Or portable: put `hermes-terminal.exe` in `release-windows\`, then from the
  repo root in PowerShell:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-shortcut.ps1
```

Requires Windows 10/11 x64 and WebView2.

### WSL (engine)

The app uses the default WSL distribution. In it:

- `hermes` must be executable in `PATH` (`bash -lic 'type -P hermes'`).
- Docker is optional (container tabs list running `hermes-*` containers).

First launch creates `~/.config/hermes-terminal/config.json` and
`~/.config/hermes-terminal/notes/`. Optional `hermes-terminal` CLI:

```bash
bash scripts/install-cli.sh
hermes-terminal update     # sync sandbox, push, reinstall, restart
hermes-terminal restart
hermes-terminal path
```

### Linux

The app itself is Windows-only (`wsl.exe`/ConPTY backend). Linux is supported
for development:

```bash
npm install && npm test && npm run build
cargo xwin check --target x86_64-pc-windows-msvc --manifest-path src-tauri/Cargo.toml
```

A real build (`tauri build`) must run on Windows.

![Hermes Terminal](docs/screenshot.png)

## Build (Windows)

Requirements: Node.js LTS, Rust stable with `x86_64-pc-windows-msvc`, Visual
Studio Build Tools, WSL 2. From the repo root:

```powershell
npm install
npm run tauri dev              # dev window
npm run tauri build            # exe + NSIS installer in src-tauri\target\release
powershell -ExecutionPolicy Bypass -File .\scripts\build-test-run.ps1  # all-in-one
```

## Usage

A Bash tab opens on launch. `+` opens a Bash tab; the three-bar button opens
the type menu (Hermes / Bash / Container). Open tabs are restored on next
launch (fresh shells). Right-click a terminal for Copy / Paste / Select All /
Find….

Sidebar (first title-bar button or `Ctrl+Shift+B`, state remembered, usable
from any tab):

- **Notes**: `+` creates `~/.config/hermes-terminal/notes/<slug>.md`; click for
  a rendered preview, **Edit in vim** opens that file in a Bash tab.
- **Config**: `config.json` opens in vim; edits apply on window focus.
- **Conversations**: recent Hermes conversations from `~/.hermes/state.db`
  (10 by default); click resumes with `hermes --resume <id>`.

Config file:

```json
{
  "fontSize": 15,
  "scrollback": 10000,
  "maxConversations": 10,
  "showReasoning": false
}
```

`showReasoning` mirrors Hermes' `display.show_reasoning` (hidden by default).
Invalid JSON shows an error in the sidebar and falls back to defaults.

| Shortcut | Action |
|---|---|
| `Ctrl+Shift+1/2/3` | New Hermes / Bash / Container tab |
| `Ctrl+Shift+T` | New Bash tab |
| `Ctrl+Shift+W` | Close tab |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Alt+1..9` | Go to tab n |
| `Ctrl+Shift+F` | Find in active terminal |
| `Ctrl+Shift+B` | Toggle sidebar |
| `Ctrl+C` / `Ctrl+V` | Copy selection or interrupt / paste |

Digits use physical key codes (AZERTY-safe). Tabs: drag to reorder,
double-click to rename, middle-click to close.

## Tests

```bash
npm test             # 45 unit tests
npx playwright test  # 22 E2E tests (mocked Tauri IPC)
```

## Project layout

- `src/main.ts` — shell: tabs, panes, shortcuts, modals.
- `src/sidebar.ts`, `src/search.ts`, `src/contextMenu.ts` — sidebar, find bar,
  right-click menu.
- `src/backend.ts` — typed Tauri IPC wrappers.
- `src/lib/` — pure helpers (`config`, `persistedTabs`, `shortcuts`,
  `markdown`, `time`, `tabOrder`, `tabTitle`, `base64`, `wheelScroll`).
- `src-tauri/src/` — Rust: `sessions`, `environment`, `config`,
  `conversations`, `notes`, `cleanup`, wired in `lib.rs`.
- `src/e2e-harness.ts`, `e2e/` — mocked IPC and Playwright specs.

## Status

Verified in a Linux sandbox: unit tests, E2E tests, `npm run build`,
`cargo xwin check` for Windows. Not verified there: interactive Windows run,
real WSL/Hermes/Docker sessions, GitHub Actions workflows.

Known limitations: forced kill skips session cleanup; restored tabs reopen
fresh shells; `hermes` must be in `PATH` (not an alias).

## License

MIT
