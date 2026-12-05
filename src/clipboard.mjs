import { spawnSync } from 'node:child_process';

export function copyToDesktop(text) {
  const commands = [
    process.env.WAYLAND_DISPLAY && ['wl-copy', '--type', 'text/plain;charset=utf-8'],
    process.env.DISPLAY && ['xclip', '-selection', 'clipboard', '-in'],
    process.env.DISPLAY && ['xsel', '--clipboard', '--input'],
  ].filter(Boolean);
  return commands.some(([command, ...args]) => spawnSync(command, args, {
    input: text, stdio: ['pipe', 'ignore', 'ignore'], timeout: 1200,
  }).status === 0);
}
