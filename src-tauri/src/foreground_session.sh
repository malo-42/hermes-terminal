token="$1"
if [ -z "$token" ]; then
  exit 2
fi

marker="HERMES_TERMINAL_SESSION=$token"
self=$$

is_marked() {
  local p="$1" entry
  [ -r "/proc/$p/environ" ] || return 1
  while IFS= read -r -d '' entry; do
    if [ "$entry" = "$marker" ]; then
      return 0
    fi
  done 2>/dev/null < "/proc/$p/environ"
  return 1
}

read_stat_fields() {
  local p="$1" line rest
  [ -r "/proc/$p/stat" ] || return 1
  line=$(cat "/proc/$p/stat" 2>/dev/null) || return 1
  rest=${line##*) }
  printf '%s\n' "$rest"
}

target_tty=0
target_tpgid=0

# Any process carrying the session marker that is attached to the session's
# terminal gives us the tty number and the current foreground process group.
for d in /proc/[0-9]*; do
  p=${d#/proc/}
  [ "$p" = "$self" ] && continue
  is_marked "$p" || continue
  rest=$(read_stat_fields "$p") || continue
  read -r _state _ppid _pgrp _session tty_nr tpgid _ <<< "$rest"
  case "$tty_nr:$tpgid" in
    ''|*[!0-9:]*) continue ;;
  esac
  if [ "$tty_nr" -gt 0 ] && [ "$tpgid" -gt 0 ]; then
    target_tty=$tty_nr
    target_tpgid=$tpgid
    break
  fi
done

if [ "$target_tpgid" -le 0 ]; then
  echo other
  exit 0
fi

# The foreground job is the process group equal to tpgid on that tty. Prefer
# its group leader, fall back to any member if the leader already exited.
leader=""
fallback=""
for d in /proc/[0-9]*; do
  p=${d#/proc/}
  [ "$p" = "$self" ] && continue
  rest=$(read_stat_fields "$p") || continue
  read -r _state _ppid pgrp _session tty_nr _tpgid _ <<< "$rest"
  [ "$tty_nr" = "$target_tty" ] || continue
  [ "$pgrp" = "$target_tpgid" ] || continue
  if [ "$p" = "$pgrp" ]; then
    leader=$p
    break
  fi
  [ -z "$fallback" ] && fallback=$p
done

fg=${leader:-$fallback}
if [ -z "$fg" ]; then
  echo other
  exit 0
fi

comm=$(cat "/proc/$fg/comm" 2>/dev/null)
cmdline=$(tr '\0' ' ' < "/proc/$fg/cmdline" 2>/dev/null)
lower_comm=${comm,,}

if [ "$lower_comm" = "hermes" ]; then
  echo hermes
  exit 0
fi

# Hermes is usually a shebang/Python entry point: only look at the command
# line when the foreground job is an interpreter/launcher, so `vim hermes` or
# `cat hermes.png` is not mistaken for Hermes.
interpreter=0
case "$lower_comm" in
  python*|node|nodejs|bun|deno|uv|uvx|pypy*|bash|sh|zsh|dash|env)
    interpreter=1
    ;;
esac

if [ "$interpreter" -eq 1 ]; then
  read -r -a args <<< "$cmdline"
  for arg in "${args[@]}"; do
    base=${arg##*/}
    case "$base" in
      hermes|hermes-agent)
        echo hermes
        exit 0
        ;;
    esac
  done

  if [[ "$cmdline" == *".local/bin/hermes"* ]] || [[ "$cmdline" == *"/hermes-agent/"* && "$cmdline" == *hermes* ]]; then
    echo hermes
    exit 0
  fi
fi

case "$lower_comm" in
  bash|zsh|fish|sh|dash|ash|ksh|mksh|tcsh|csh|nu)
    echo bash
    exit 0
    ;;
esac

echo other
