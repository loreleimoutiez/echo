#!/usr/bin/env bash
set -euo pipefail

root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)"
target="$root/.env.local"
if [[ ! -t 0 ]]; then
  printf '%s\n' 'Open this setup in a local terminal.' >&2
  exit 1
fi
if [[ -L "$target" || ( -e "$target" && ! -f "$target" ) ]]; then
  printf '%s\n' 'Set up the provider manually because .env.local is not a regular file.' >&2
  exit 1
fi
umask 077
stage="$(mktemp -- "$root/.env.local.XXXXXXXX")"
trap 'rm -f -- "$stage"' EXIT

keep_settings() {
  if [[ -f "$target" ]]; then
    awk -v keys="$1" '$0 !~ ("^[[:space:]]*(export[[:space:]]+)?(" keys ")[[:space:]]*=")' "$target"
  fi
}

case "${1:-}" in
  openrouter)
    read -r -p 'OpenRouter model ID: ' model
    [[ "$model" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._:-]+$ ]] || { printf 'Enter a provider/model ID.\n' >&2; exit 1; }
    read -rs -p 'OpenRouter API key: ' key
    printf '\n'
    [[ "$key" =~ ^[A-Za-z0-9._-]+$ ]] || { printf 'Enter a valid API key.\n' >&2; exit 1; }
    keep_settings 'ECHO_CHAT_PROVIDER|ECHO_CHAT_BASE_URL|ECHO_CHAT_MODEL|ECHO_CHAT_API_KEY' > "$stage"
    printf 'ECHO_CHAT_PROVIDER=openai-compatible\nECHO_CHAT_BASE_URL=https://openrouter.ai/api/v1\nECHO_CHAT_MODEL=%s\nECHO_CHAT_API_KEY=%s\n' "$model" "$key" >> "$stage"
    ;;
  voice)
    read -r -p 'ElevenLabs voice ID: ' voice
    [[ "$voice" =~ ^[A-Za-z0-9]+$ ]] || { printf 'Enter a valid voice ID.\n' >&2; exit 1; }
    read -rs -p 'ElevenLabs API key: ' key
    printf '\n'
    [[ "$key" =~ ^[A-Za-z0-9._-]+$ ]] || { printf 'Enter a valid API key.\n' >&2; exit 1; }
    keep_settings 'ELEVENLABS_API_KEY|ELEVENLABS_VOICE_ID' > "$stage"
    printf 'ELEVENLABS_API_KEY=%s\nELEVENLABS_VOICE_ID=%s\n' "$key" "$voice" >> "$stage"
    ;;
  codex)
    keep_settings 'ECHO_CHAT_PROVIDER|ECHO_CHAT_BASE_URL|ECHO_CHAT_MODEL|ECHO_CHAT_API_KEY' > "$stage"
    printf 'ECHO_CHAT_PROVIDER=codex\n' >> "$stage"
    ;;
  *)
    printf '%s\n' 'Usage: echo-tui configure {openrouter|voice|codex}' >&2
    exit 2 ;;
esac
mv -fT -- "$stage" "$target"
printf '%s\n' 'Saved locally. Reload Echo and restart Echo Remote if it is running.'
