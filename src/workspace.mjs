import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { parseEnv } from 'node:util';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { savedTheme, tmuxThemeCommands } from './theme.mjs';
import { workspaceDirectory, workspaceTabArgs } from './workspace-controls.mjs';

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
  ,     Rename the current tab (or right-click a tab and choose Rename)
  &     Close a tab
  Q     Close the workspace and all its tabs
  ?     List shortcuts

Click a tab in the tmux status bar to switch. In Echo, F5 or Workspace opens
the launcher, and F6 opens Echo Settings. From a shell, echo-tui shell, codex, or assistant can open tabs
in a different directory. Closing the workspace closes its running terminals.`;

function terminal(args, env = process.env) {
  const result = spawnSync('tmux', args, { stdio: 'inherit', env });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function initialTheme(project) {
  let database;
  try {
    let directory = process.env.ECHO_DATA_DIR;
    for (const name of ['.env.local', '.env']) {
      const file = path.join(root, name);
      if (directory === undefined && existsSync(file)) directory = parseEnv(readFileSync(file, 'utf8')).ECHO_DATA_DIR;
    }
    directory ||= path.join(root, '.data');
    const file = path.resolve(path.isAbsolute(directory) ? directory : path.resolve(workspaceDirectory(project), directory),
      'echo.sqlite');
    if (existsSync(file)) {
      database = new DatabaseSync(file, { readOnly: true });
      const setting = database.prepare('SELECT value FROM settings WHERE key = ?');
      return savedTheme(key => setting.get(key)?.value);
    }
  } catch {
    // The shell launcher stays available if the chat settings cannot be read.
  } finally {
    database?.close();
  }
  return savedTheme(() => undefined);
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
    if (mode === 'codex') delete process.env.ECHO_CHAT_API_KEY;
    const args = workspaceTabArgs(mode || 'assistant', directory);
    if (socket) {
      process.exitCode = terminal(['-L', socket, 'new-window', '-t', 'echo:', ...args]);
    } else {
      const name = `echo-${randomUUID()}`;
      process.exitCode = terminal(
        ['-L', name, '-f', path.join(root, 'workspace.tmux.conf'), 'new-session', '-s', 'echo', ...args,
          ';', ...tmuxThemeCommands(initialTheme(directory))],
        { ...process.env, ECHO_TMUX_SOCKET: name, TMUX: '' },
      );
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
