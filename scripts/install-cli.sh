#!/usr/bin/env bash
# Installs the `hermes-terminal` command into ~/.local/bin (WSL side).
# Usage: bash scripts/install-cli.sh
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
source_shim="$script_dir/hermes-terminal.sh"
if [ ! -f "$source_shim" ]; then
  printf 'Missing %s\n' "$source_shim" >&2
  exit 1
fi

bin_dir="$HOME/.local/bin"
mkdir -p "$bin_dir"
install -m 0755 "$source_shim" "$bin_dir/hermes-terminal"
printf 'Installed %s/hermes-terminal\n' "$bin_dir"

# Interactive Bash tabs (bash -i) read ~/.bashrc, so PATH must be set there.
bashrc="$HOME/.bashrc"
touch "$bashrc"
if ! grep -Fq '.local/bin' "$bashrc"; then
  {
    printf '\n# Added by Hermes Terminal: hermes-terminal command\n'
    printf 'case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) export PATH="$HOME/.local/bin:$PATH" ;; esac\n'
  } >>"$bashrc"
  printf 'Added ~/.local/bin to PATH in %s\n' "$bashrc"
fi

if ! command -v hermes-terminal >/dev/null 2>&1; then
  printf 'Open a new tab (or run: export PATH="$HOME/.local/bin:$PATH") then try: hermes-terminal update\n'
fi
