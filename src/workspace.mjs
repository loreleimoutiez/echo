import { spawnSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const [mode, directory, ...extra] = process.argv.slice(2);
const socket = process.env.ECHO_TMUX_SOCKET;
const help = `Usage: echo-tui [shell|codex|assistant] [directory]
       echo-tui --help

Echo workspace shortcuts (press Ctrl-b first)
  t     Open a shell in the current pane's directory
  C     Open native Codex in the current pane's directory
  e     Open Echo in the current pane's directory
  w     Choose a tab
  n/p   Next/previous tab
  &     Close a tab
  Q     Close the workspace and all its tabs
  ?     List shortcuts

Run echo-tui shell, codex, or assistant from a shell to select a different
directory. Closing the workspace closes its running terminals.`;

function terminal(args, env = process.env) {
  const result = spawnSync('tmux', args, { stdio: 'inherit', env });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

try {
  if (mode === '--help' || mode === '-h') {
    console.log(help);
  } else if (mode === '_chat' && !directory) {
    const { chat } = await import('./assistant.mjs');
    await chat();
  } else {
    if (extra.length || (mode && !['shell', 'codex', 'assistant'].includes(mode))) {
      throw Error(help);
    }
    const cwd = realpathSync(directory === '~' ? homedir() : directory || process.cwd());
    if (!statSync(cwd).isDirectory()) throw Error('Choose a directory.');
    const title = { shell: 'Shell', codex: 'Codex', assistant: 'Echo' }[mode || 'assistant'];
    const command = { Shell: [], Codex: ['env', '-u', 'ECHO_CHAT_API_KEY', 'codex'], Echo: ['echo-tui', '_chat'] }[title];
    if (title === 'Codex') delete process.env.ECHO_CHAT_API_KEY;
    if (socket) {
      process.exitCode = terminal(['-L', socket, 'new-window', '-t', 'echo:', '-c', cwd, '-n', title, ...command]);
    } else {
      const name = `echo-${randomUUID()}`;
      process.exitCode = terminal(
        ['-L', name, '-f', path.join(root, 'workspace.tmux.conf'), 'new-session', '-s', 'echo', '-c', cwd, '-n', title, ...command],
        { ...process.env, ECHO_TMUX_SOCKET: name, TMUX: '' },
      );
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
