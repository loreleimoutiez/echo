#!/usr/bin/env bash
set -euo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
if (( $# != 1 )); then
  printf 'Usage: %s <archive.tar.gz>\n' "$0" >&2
  exit 2
fi
archive="$(realpath -m -- "$1")"
if [[ -e "$archive" || -L "$archive" ]]; then
  printf 'Archive already exists: %s\n' "$archive" >&2
  exit 2
fi

# Package tracked runtime files, including local changes. Keep local data,
# environment overrides, Git history, and installed modules out of the archive.
{
  git -C "$root" ls-files -z -- \
    .env.example README.md package.json package-lock.json install.sh start.sh \
    workspace.tmux.conf assets bin docs providers src workflows ':(exclude)src/optional-setup.sh' ':(exclude)assets/remote/sw.js' ':(exclude)assets/echo.ico' ':(exclude)workflows/project-report.yaml'
  printf '%s\0' windows-shortcut.ps1 windows-install.ps1 src/optional-setup.sh assets/remote/sw.js assets/echo.ico workflows/project-report.yaml
} | tar --directory="$root" --transform='s,^,echo/,' --null --files-from=- -czf "$archive"
printf 'Created %s\n' "$archive"
