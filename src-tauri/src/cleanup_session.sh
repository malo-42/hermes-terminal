token="$1"
if [ -z "$token" ]; then
  exit 2
fi

marker="HERMES_TERMINAL_SESSION=$token"
self=$$
declare -A doomed=()

has_marker() {
  local p="$1" entry
  [ -r "/proc/$p/environ" ] || return 1
  while IFS= read -r -d '' entry; do
    if [ "$entry" = "$marker" ]; then
      return 0
    fi
  done 2>/dev/null < "/proc/$p/environ"
  return 1
}

parent_of() {
  local p="$1" line rest state ppid
  [ -r "/proc/$p/stat" ] || return 1
  IFS= read -r line < "/proc/$p/stat" || return 1
  rest=${line##*) }
  read -r state ppid _ <<< "$rest"
  case "$ppid" in
    ''|*[!0-9]*) return 1 ;;
  esac
  printf '%s' "$ppid"
}

collect() {
  local d p pp changed=1

  # Every process launched by the session inherits the session marker.
  for d in /proc/[0-9]*; do
    p=${d#/proc/}
    [ "$p" = "$self" ] && continue
    [ "$p" = "1" ] && continue
    if [ -z "${doomed[$p]:-}" ] && has_marker "$p"; then
      doomed[$p]=1
    fi
  done

  # Include descendants even when they cleared their environment (sudo,
  # env -i, a daemonizing child) so nothing can escape the cleanup.
  while [ "$changed" = "1" ]; do
    changed=0
    for d in /proc/[0-9]*; do
      p=${d#/proc/}
      [ "$p" = "$self" ] && continue
      [ "$p" = "1" ] && continue
      [ -n "${doomed[$p]:-}" ] && continue
      pp=$(parent_of "$p" 2>/dev/null) || continue
      if [ -n "$pp" ] && [ -n "${doomed[$pp]:-}" ]; then
        doomed[$p]=1
        changed=1
      fi
    done
  done
}

signal_all() {
  local sig="$1" p
  local pids=()
  for p in "${!doomed[@]}"; do
    [ -d "/proc/$p" ] || continue
    pids+=("$p")
  done
  if [ "${#pids[@]}" -gt 0 ]; then
    kill -s "$sig" "${pids[@]}" 2>/dev/null || true
  fi
}

collect
if [ "${#doomed[@]}" -eq 0 ]; then
  exit 0
fi

signal_all TERM
sleep 0.25
collect
signal_all KILL
exit 0
