import { spawnSync } from 'node:child_process';

export function copyToDesktop(text) {
  const commands = [
    process.env.WAYLAND_DISPLAY && ['wl-copy', '--type', 'text/plain;charset=utf-8'],
    process.env.DISPLAY && ['xclip', '-selection', 'clipboard', '-in'],
    process.env.DISPLAY && ['xsel', '--clipboard', '--input'],
  ].filter(Boolean);
  const copied = commands.some(([command, ...args]) => spawnSync(command, args, {
    input: text, stdio: ['pipe', 'ignore', 'ignore'], timeout: 1200,
  }).status === 0);
  if (copied || !process.env.WSL_DISTRO_NAME) return copied;
  return spawnSync('clip.exe', [], {
    input: Buffer.from('\uFEFF' + text, 'utf16le'), stdio: ['pipe', 'ignore', 'ignore'], timeout: 1200,
  }).status === 0;
}

export function readDesktopClipboard() {
  const commands = [
    process.env.WAYLAND_DISPLAY && ['wl-paste', '--no-newline'],
    process.env.DISPLAY && ['xclip', '-selection', 'clipboard', '-out'],
    process.env.DISPLAY && ['xsel', '--clipboard', '--output'],
    process.env.WSL_DISTRO_NAME && ['powershell.exe', '-NoProfile', '-NonInteractive', '-Command',
      '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); [Console]::Write((Get-Clipboard -Raw))'],
  ].filter(Boolean);
  for (const [command, ...args] of commands) {
    const result = spawnSync(command, args, { timeout: 1200, maxBuffer: 4 * 1024 * 1024 });
    if (result.status === 0) return result.stdout;
  }
}
