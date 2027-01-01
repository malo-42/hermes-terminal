# Hermes Terminal

A Windows terminal for WSL in a single window, with Hermes, Bash, and Docker
container tabs. WSL stays the engine; the app provides the interface
(Tauri 2, xterm.js, ConPTY through `portable-pty`).

![Hermes Terminal](docs/screenshot.png)

## Features

- **One window, several tabs.** Hermes, Bash, and container sessions, each in
  its own ConPTY with its own process, size, and resize handling.
- **Dynamic tab titles.** Typing `hermes` in a Bash tab turns it into a Hermes
  tab (title and logo); leaving Hermes turns it back into Bash. Container tabs
  keep a fixed title. A manually renamed tab is never overwritten.
- **Hermes discovery at launch.** `hermes` is resolved through the same
  login/interactive shell you use (`bash -lic 'type -P hermes'`); no
  installation path is hard-coded. If the executable cannot be found, the app
  shows a clear error.
- **Docker container tabs.** Running containers whose names start with
  `hermes-` are discovered through Docker in WSL, or `docker.exe` as a
  fallback. One container opens directly, several open a picker, none shows an
  explicit message.
- **Real terminal rendering.** xterm.js with full ANSI/256/truecolor support;
  PTY output is transferred as raw bytes so UTF-8 sequences split across reads
  are handled correctly.
- **Clean teardown.** Every process started by a session carries a
  `HERMES_TERMINAL_SESSION=<token>` marker. Closing a tab kills the marked
  processes and all their descendants in WSL and inside the container.
- **Safe close.** Closing a tab or the app asks for confirmation while sessions
  remain open.
- **Keyboard-layout aware shortcuts.** Digits are read from physical key codes
  (`event.code`), so shortcuts work on AZERTY as well as QWERTY, and `Ctrl+Alt`
  (AltGr) is never used as a shortcut.

## Requirements

- Windows 10/11 x64.
- WSL 2 with a working default distribution.
- WebView2 (already present on Windows 11, installable on Windows 10).
- Hermes installed in the default WSL distribution, with `hermes` discoverable
  by `bash -lic 'type -P hermes'` (an executable in `PATH`, not a shell alias
  or function).
- Docker Desktop with WSL integration enabled for the distribution, or Docker
  reachable through `wsl -e docker`. `docker.exe` in `PATH` is accepted as a
  fallback.

To build from source you also need Node.js LTS and Rust stable with the MSVC
target and the Visual Studio Build Tools ("Desktop development with C++"
workload and the Windows SDK).

## Getting started

### Prebuilt release

Download the NSIS installer (`*_x64-setup.exe`) from the repository's GitHub
Releases page and run it. Releases are built by the `Release` workflow (see
`.github/workflows/release.yml`) whenever a `v*` tag is pushed.

### Build from source

```powershell
git clone https://github.com/<your-account>/hermes-terminal.git
cd hermes-terminal
npm install
npm run build
npm run tauri dev        # development window
npm run tauri build      # release build + NSIS installer
```

Build outputs:

- `src-tauri\target\release\hermes-terminal.exe`
- `src-tauri\target\release\bundle\nsis\` (installer)

### Scripts (Windows PowerShell)

Check the environment (Node, Rust, WSL, Hermes, Docker):

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\preflight.ps1
```

All-in-one (preflight, install, unit tests, frontend build, E2E tests, Windows
build + NSIS installer, then launch):

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\build-test-run.ps1
```

Install shortcuts (copies `release-windows\hermes-terminal.exe` into
`%LOCALAPPDATA%\Programs\Hermes Terminal` and creates Desktop and Start menu
shortcuts). Copy the executable from `src-tauri\target\release\` into
`release-windows\` first if you built it locally:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-shortcut.ps1
```

## Tests

```powershell
npm test                 # 23 unit tests (Vitest)
npx playwright install chromium
npx playwright test      # 12 E2E tests (Playwright)
```

The E2E suite runs the real UI in Chromium against a scripted in-memory Tauri
IPC harness (`src/e2e-harness.ts`, enabled by `?e2e` in dev mode). It covers
tabs and reordering, the launcher menu, physical-key shortcuts, navigation,
close confirmations, middle-click close, renaming, container flows (none / one
/ several / error / cancel), copy and multi-line paste, resize, the title bar,
quit confirmation, the default Bash tab, and dynamic Bash <-> Hermes title and
logo.

On Linux, `playwright.config.ts` uses `/usr/bin/chromium` when it exists;
elsewhere Playwright uses the browser installed by
`npx playwright install chromium`.

## Behaviour

- **Startup:** a Bash tab opens automatically in the default WSL
  distribution. Closing the last tab leaves an empty stage with the `+`
  button.
- **Launcher:** `+` opens a menu with Hermes, Bash, and Container, each with
  its shortcut.
- **Tab title and logo:** in a Bash tab, running `hermes` turns the tab into
  Hermes (title and logo); leaving Hermes returns it to Bash. The Hermes logo
  is read at launch from `%USERPROFILE%\Downloads\hermes.png`; when it is
  absent, Hermes tabs have no logo. Clearing a custom title restores automatic
  titles.
- **Appearance:** Cascadia Mono 15 px in the terminal, 14 px in the UI, dark
  `#0b0b0b` background, orange `#ffaf00` accent, dimmed `ls` directory blue.
- **Tab strip:** drag to reorder, middle-click to close, double-click to
  rename, close button to close.
- **Title bar:** drag an empty area to move the window; double-click to
  maximize or restore.
- **Shortcuts:**
  - `Ctrl+Shift+1/2/3`: Hermes / Bash / Container.
  - `Ctrl+Shift+T`, then `1/2/3`: open the menu, then choose.
  - `Ctrl+Shift+W`: close the active tab (with confirmation).
  - `Ctrl+Tab` / `Ctrl+Shift+Tab`: next / previous tab.
  - `Alt+1..9`: go to tab n.
  - `Ctrl+C`: copy when there is a selection, otherwise send the interrupt.
  - `Ctrl+V`: paste through `xterm.paste()` (bracketed paste aware).
  - Everything else goes to the shell. Letters are matched on the produced
    character (so the key labelled `W` on AZERTY closes a tab); digits are
    matched on `event.code`; `Ctrl+Alt` is never used.
- **Sessions:**
  - Hermes: an interactive Bash session (`bash -i`) with the resolved
    `hermes` path pre-typed in the PTY. Hermes runs as the foreground job, and
    quitting Hermes returns to the Bash prompt in the same tab.
  - Bash: `wsl.exe --cd ~ -e env ... bash -i`.
  - Foreground detection: every 750 ms an embedded script reads `/proc` in
    WSL (marker `HERMES_TERMINAL_SESSION`) and compares the terminal's
    foreground process group. Container tabs keep their fixed title.
  - Container: `docker exec -it -w / ... bash -i`, with `docker` in WSL or
    `docker.exe` depending on which responds.
- **Rendering:** each tab has its own PTY, a single child, an initial size, and
  propagated resizes. PTY output is sent as base64 and decoded into a
  `Uint8Array` in xterm.js.
- **Cleanup:** each session carries `HERMES_TERMINAL_SESSION=<token>`. On
  close, an embedded Bash script kills the marked processes and all their
  descendants (TERM then KILL) in WSL and in the container, then the ConPTY
  client is killed and awaited. A process that cleared its environment is
  still killed if it descends from a marked process.

## Project status

Verified in a Linux sandbox:

- 23 TypeScript unit tests (`npm test`).
- 12 Playwright E2E tests in Chromium with simulated Tauri IPC (listed above).
- Frontend production build (`npm run build`).
- Rust compilation check for the Windows target
  (`cargo xwin check --target x86_64-pc-windows-msvc`).
- Windows cross-compilation with
  `cargo xwin build --release --target x86_64-pc-windows-msvc --features tauri/custom-protocol`.
  The `tauri/custom-protocol` feature is required: without it Tauri produces a
  development binary that loads `http://127.0.0.1:1420` instead of the embedded
  frontend.
- The foreground-detection script on a real Linux pseudo-terminal
  (bash -> hermes -> bash; commands mentioning `hermes.png` ignored).
- The cleanup script on a real Linux kernel: marked processes and descendants
  killed, control process untouched.

Not verified here:

- The app has not been run interactively on Windows.
- No real WSL, Hermes, or Docker session has been opened; the sandbox has
  neither `wsl.exe` nor a Docker socket. Real Hermes and Docker integration
  should be validated on a Windows machine with
  `scripts\preflight.ps1` and `npm run tauri dev`.
- The GitHub Actions workflows have not been executed from this sandbox.

## Known limitations

- A forced termination (Task Manager) does not run cleanup; no sweep happens
  on the next launch.
- If `hermes` is a Bash alias or function rather than an executable in `PATH`,
  `type -P hermes` returns nothing: the app shows an explicit error, but
  resolution would need to be adapted.
- Tabs are not persisted between launches.
- The `cargo xwin` cross-build from Linux is a convenience for testing; the
  supported way to produce the installer is `npm run tauri build` on Windows
  (or the Release workflow).

## Project structure

```text
src/                  UI (main.ts, backend.ts, style.css, lib/, unit tests)
src/e2e-harness.ts    scripted Tauri IPC mock for Playwright
e2e/                  browser tests
src-tauri/src/        Rust backend
  environment.rs      WSL / Hermes / Docker probes
  sessions.rs         per-tab PTY, commands and events
  cleanup.rs          host/container-side cleanup
  cleanup_session.sh  embedded Bash cleanup script
  foreground_session.sh embedded foreground-detection script
  lib.rs              Tauri commands and lifecycle
src-tauri/capabilities/default.json
scripts/              preflight.ps1, build-test-run.ps1, install-shortcut.ps1
docs/                 README screenshot
release-windows/      local folder for a compiled executable (not tracked)
.github/workflows/    CI and release workflows
```

## License

MIT
