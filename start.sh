#!/usr/bin/env bash
set -euo pipefail
echo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
export PATH="$PATH:$HOME/.local/bin"
if [[ -z "${ECHO_NODE_BIN:-}" ]] && ! command -v node >/dev/null; then
  shopt -s nullglob
  echo_nodes=("$HOME"/.nvm/versions/node/v*/bin/node)
  if (("${#echo_nodes[@]}")); then
    ECHO_NODE_BIN="$(printf '%s\n' "${echo_nodes[@]}" | sort -V | tail -n 1)"
    export ECHO_NODE_BIN
  fi
fi
exec "$echo_root/bin/echo-tui" "$@"
