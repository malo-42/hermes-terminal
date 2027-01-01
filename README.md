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

| Shortcut | Action |
|---|---|
| `Ctrl+Shift+1/2/3` | New Hermes / Bash / Container tab |
| `Ctrl+Shift+T` | New terminal tab (Bash), like `+` |
| `Ctrl+Shift+W` | Close the active tab (asks confirmation) |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next / previous tab |
| `Alt+1..9` | Go to tab n |
| `Ctrl+C` | Copy when text is selected, otherwise send interrupt |
| `Ctrl+V` | Paste (bracketed paste aware) |

Digits are read from physical key codes, so shortcuts work on AZERTY. Tabs:
drag to reorder, double-click to rename, middle-click to close. Typing `hermes`
in a Bash tab switches its title and logo to Hermes, and back to Bash when
Hermes exits. Both tab logos are bundled in the repo: `src/assets/logo-hermes.png`
(Hermes mascot) and `src/assets/logo-bash.png` (the app icon).

## Tests

```bash
npm test                     # 28 unit tests
npx playwright install chromium
npx playwright test          # 13 E2E tests in Chromium with mocked Tauri IPC
```

## Status

Verified in a Linux sandbox: unit tests, E2E tests, `npm run build`, and
`cargo xwin check --target x86_64-pc-windows-msvc`. Not verified there: an
interactive Windows run, real WSL/Hermes/Docker sessions, and the GitHub
Actions workflows (CI on push/PR; Release on `v*` tags, draft NSIS release).

Known limitations: a forced kill (Task Manager) skips session cleanup; tabs are
not persisted; `hermes` must be an executable in `PATH`, not a shell alias or
function.

## License

MIT
