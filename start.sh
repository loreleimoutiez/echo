#!/usr/bin/env bash
set -euo pipefail
echo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
exec "$echo_root/bin/echo-tui" "$@"
