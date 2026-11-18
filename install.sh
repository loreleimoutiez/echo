#!/usr/bin/env bash
set -euo pipefail

fail() {
  printf 'Echo installer: %s\n' "$*" >&2
  exit 1
}

root="$(cd -- "$(dirname -- "$(readlink -f -- "${BASH_SOURCE[0]}")")" && pwd -P)"
entry="$root/bin/echo-tui"
icon="$root/assets/echo.svg"
[[ -x "$entry" && -f "$icon" && -f "$root/package-lock.json" ]] ||
  fail "Run install.sh from a complete Echo source checkout."

[[ "${HOME:-}" == /* && -d "$HOME" ]] || fail "HOME must be an absolute path to a directory."
bin_dir="${HOME%/}/.local/bin"
data_dir="${XDG_DATA_HOME:-}"
[[ "$data_dir" == /* ]] || data_dir="${HOME%/}/.local/share"
applications="${data_dir%/}/applications"
command_file="$bin_dir/echo-tui"
desktop_file="$applications/echo.desktop"
printf -v source_marker '# Echo installer source: %q' "$root"
export PATH="$PATH:$bin_dir"

find_executable() {
  local executable
  executable="$(type -P -- "$1")" && [[ -f "$executable" && -x "$executable" ]] || return 1
  realpath -s -- "$executable"
}

matches_legacy_desktop() {
  cmp -s -- "$1" <(printf '%s\n' \
    '[Desktop Entry]' 'Version=1.0' 'Type=Application' 'Name=Echo' \
    'Comment=Terminal workspace and AI working partner' \
    "Exec=$root/start.sh" "Path=$root" 'Icon=utilities-terminal' \
    'Terminal=true' 'Categories=Utility;' 'StartupNotify=false')
}

check_destination() {
  local file="$1" header="$2" first_line second_line
  if [[ -L "$file" ]]; then
    if [[ "$file" == "$command_file" && "$(readlink -f -- "$file")" == "$entry" ]]; then
      return
    fi
  elif [[ ! -e "$file" ]]; then
    return
  elif [[ -f "$file" ]]; then
    if [[ "$file" == "$desktop_file" ]] && matches_legacy_desktop "$file"; then
      return
    fi
    {
      IFS= read -r first_line && IFS= read -r second_line
    } < "$file" &&
      [[ "$first_line" == "$header" && "$second_line" == "$source_marker" ]] && return
  fi
  fail "Refusing to overwrite $file. Move it aside if you want to install Echo here."
}

check_destination "$command_file" '#!/bin/bash'
check_destination "$desktop_file" '[Desktop Entry]'

node_bin="$(find_executable node)" || fail "Node.js 22.13 or newer is required. Make node available on PATH."
node_version="$("$node_bin" --version)" || fail "Could not run $node_bin."
if [[ ! "$node_version" =~ ^v([0-9]+)\.([0-9]+)\.[0-9]+$ ]] ||
   ! (( 10#${BASH_REMATCH[1]} > 22 || (10#${BASH_REMATCH[1]} == 22 && 10#${BASH_REMATCH[2]} >= 13) )); then
  fail "Node.js 22.13 or newer is required. Found $node_version."
fi

export PATH="${node_bin%/*}:$PATH"
npm_bin="$(find_executable npm)" || fail "npm is required. Make npm available on PATH."
tmux_bin="$(find_executable tmux)" || fail "tmux 3.4 or newer is required. Make tmux available on PATH."
tmux_version="$("$tmux_bin" -V)" || fail "Could not run $tmux_bin."
if [[ ! "$tmux_version" =~ ^tmux\ ([0-9]+)\.([0-9]+) ]] ||
   ! (( 10#${BASH_REMATCH[1]} > 3 || (10#${BASH_REMATCH[1]} == 3 && 10#${BASH_REMATCH[2]} >= 4) )); then
  fail "tmux 3.4 or newer is required. Found $tmux_version."
fi
awf_bin="$(find_executable awf)" || fail "AWF is required. Make awf available on PATH."
codex_bin="$(find_executable codex)" || fail "Codex CLI is required. Make codex available on PATH."

(cd -- "$root" && "$npm_bin" ci) || fail "npm ci failed in $root."

# Desktop entries parse string escapes before applying Exec argument quoting.
desktop_string() {
  local value="$1"
  value="${value//\\/\\\\}"
  value="${value//$'\n'/\\n}"
  value="${value//$'\r'/\\r}"
  value="${value//$'\t'/\\t}"
  value="${value// /\\s}"
  printf '%s' "$value"
}

desktop_exec() {
  local value="$1"
  value="${value//\\/\\\\}"
  value="${value//\"/\\\"}"
  value="${value//\`/\\\`}"
  value="${value//\$/\\\$}"
  value="${value//%/%%}"
  # Literal spaces inside the quoted argument are already protected.
  value="${value//\\/\\\\}"
  printf '"%s"' "$value"
}

mkdir -p -- "$bin_dir" "$applications"
command_tmp=''
desktop_tmp=''
cleanup() {
  [[ -z "$command_tmp" ]] || rm -f -- "$command_tmp"
  [[ -z "$desktop_tmp" ]] || rm -f -- "$desktop_tmp"
}
trap cleanup EXIT
command_tmp="$(mktemp -- "$bin_dir/.echo-tui.XXXXXXXX")"
desktop_tmp="$(mktemp -- "$applications/.echo.desktop.XXXXXXXX")"

runtime_path="${node_bin%/*}:${tmux_bin%/*}:${awf_bin%/*}:${codex_bin%/*}:$bin_dir"
{
  printf '#!/bin/bash\n%s\n' "$source_marker"
  printf 'export PATH=%q:"$PATH"\n' "$runtime_path"
  printf 'export ECHO_NODE_BIN=%q\n' "$node_bin"
  printf 'exec %q "$@"\n' "$entry"
} > "$command_tmp"
chmod 755 -- "$command_tmp"

{
  printf '[Desktop Entry]\n%s\n' "$source_marker"
  printf 'Type=Application\nName=Echo\nTerminal=true\nCategories=Utility;\n'
  printf 'Exec=%s\n' "$(desktop_exec "$command_file")"
  printf 'Icon=%s\n' "$(desktop_string "$icon")"
  printf 'Path=%s\n' "$(desktop_string "$HOME")"
} > "$desktop_tmp"
chmod 644 -- "$desktop_tmp"

publish() {
  local staged="$1" destination="$2" header="$3"
  if [[ -e "$destination" || -L "$destination" ]]; then
    check_destination "$destination" "$header"
    mv -fT -- "$staged" "$destination"
  else
    ln -T -- "$staged" "$destination" || fail "Could not install $destination."
  fi
}

publish "$command_tmp" "$command_file" '#!/bin/bash'
publish "$desktop_tmp" "$desktop_file" '[Desktop Entry]'
printf 'Installed Echo command at %s\nInstalled Echo desktop launcher at %s\n' "$command_file" "$desktop_file"
