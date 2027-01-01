#!/usr/bin/env bash
# WSL command line for Hermes Terminal.
# Installed into ~/.local/bin by scripts/install-cli.sh.
set -euo pipefail

REPO="${HERMES_TERMINAL_REPO:-$HOME/hermes-terminal}"
SANDBOX="${HERMES_TERMINAL_SANDBOX:-$HOME/.hermes/sandboxes/docker/default/workspace/hermes-terminal}"

die() {
  printf 'hermes-terminal: %s\n' "$1" >&2
  exit 1
}

usage() {
  cat <<'EOF'
Usage: hermes-terminal <command>

Commands:
  update    Pull the latest build, push it to GitHub, reinstall the app and restart it
  restart   Restart the installed app
  path      Print the installed executable path
EOF
}

require_windows() {
  command -v powershell.exe >/dev/null 2>&1 ||
    die "run this inside WSL (powershell.exe was not found)"
}

repo_root() {
  [ -d "$REPO/.git" ] || die "repository not found: $REPO (set HERMES_TERMINAL_REPO)"
  printf '%s\n' "$REPO"
}

run_windows_script() {
  local script="$1"
  shift
  local win_script
  win_script="$(wslpath -w "$script")"
  powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$win_script" "$@"
}

cmd_update() {
  require_windows
  local repo staged
  repo="$(repo_root)"
  staged="$repo/release-windows/hermes-terminal.exe"

  if [ -f "$SANDBOX/release-windows/hermes-terminal.exe" ]; then
    printf 'Syncing %s from %s...\n' "$repo" "$SANDBOX"
    git -C "$repo" pull --no-edit "$SANDBOX" main
    mkdir -p "$repo/release-windows"
    cp "$SANDBOX/release-windows/hermes-terminal.exe" "$staged"
    if ! GIT_TERMINAL_PROMPT=0 git -C "$repo" push origin main; then
      printf 'hermes-terminal: warning: git push failed, continuing the local update\n' >&2
    fi
  elif [ ! -f "$staged" ]; then
    die "no built executable found in $repo/release-windows (build the app first)"
  fi

  # Keep the installed CLI in sync with the repo.
  local cli_target="$HOME/.local/bin/hermes-terminal"
  if [ -f "$repo/scripts/hermes-terminal.sh" ] && [ -d "$HOME/.local/bin" ] &&
    ! cmp -s "$repo/scripts/hermes-terminal.sh" "$cli_target"; then
    install -m 0755 "$repo/scripts/hermes-terminal.sh" "$cli_target"
  fi

  printf 'Installing the new build and restarting the app...\n'
  run_windows_script "$repo/scripts/update-app.ps1" -Source "$(wslpath -w "$staged")"
}

cmd_restart() {
  require_windows
  local repo
  repo="$(repo_root)"
  run_windows_script "$repo/scripts/update-app.ps1" -RestartOnly
}

cmd_path() {
  if command -v powershell.exe >/dev/null 2>&1; then
    powershell.exe -NoProfile -Command \
      '[IO.Path]::Combine($env:LOCALAPPDATA, "Programs", "Hermes Terminal", "hermes-terminal.exe")' |
      tr -d '\r'
  else
    printf '%s\n' '%LOCALAPPDATA%\Programs\Hermes Terminal\hermes-terminal.exe'
  fi
}

case "${1:-}" in
  update) cmd_update ;;
  restart) cmd_restart ;;
  path) cmd_path ;;
  "" | -h | --help | help) usage ;;
  *)
    printf 'hermes-terminal: unknown command: %s\n\n' "$1" >&2
    usage >&2
    exit 2
    ;;
esac
