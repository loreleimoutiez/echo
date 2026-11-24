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
const dockSocket = process.env.ECHO_DOCK_SOCKET;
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

function dockClient(name, split = false) {
  const view = split ? ['ECHO_DOCK_VIEW=1'] : [];
  return ['env', '-u', 'TMUX', '-u', 'TMUX_PANE', ...view, 'tmux', '-T', 'RGB', '-L', name, 'attach-session', '-t', 'echo'];
}

function splitDock(name, target) {
  return ['split-window', '-d', '-h', '-l', '38%', '-t', target, ...dockClient(name, true)];
}

function startWorkspace(mode, directory) {
  const name = `echo-${randomUUID()}`;
  const features = /^(truecolor|24bit)$/i.test(process.env.COLORTERM ?? '') ? ['-T', 'RGB'] : [];
  const themeCommands = tmuxThemeCommands(initialTheme(directory));
  const args = workspaceTabArgs(mode, directory);
  const env = { ...process.env, ECHO_TMUX_SOCKET: name, TMUX: '' };
  const dock = process.stdin.isTTY && process.stdout.isTTY ? `${name}-dock` : undefined;
  const start = ['new-session', '-s', 'echo'];
  const launcher = [...features, '-L', name, '-f', path.join(root, 'workspace.tmux.conf')];

  if (!dock) {
    if (mode === 'codex') delete env.ECHO_CHAT_API_KEY;
    return terminal([...launcher, ...start, ...args, ';', ...themeCommands], env);
  }
  env.ECHO_DOCK_SOCKET = dock;
  const status = terminal([
    '-L', dock, '-f', '/dev/null', ...start, '-d', ...workspaceTabArgs('assistant', directory), '--welcome',
    ';', 'set-option', '-t', 'echo', 'status', 'off',
    ';', 'set-option', '-t', 'echo', 'prefix', 'None',
    ';', 'set-hook', '-g', 'client-attached', 'set-option -g exit-unattached on',
    ';', ...themeCommands,
  ], env);
  if (status !== 0) return status;
  try {
    if (mode === 'codex') delete env.ECHO_CHAT_API_KEY;
    const window = mode === 'assistant' ? [...args.slice(0, 4), ...dockClient(dock)] : args;
    const split = mode === 'assistant' ? [] : [';', ...splitDock(dock, 'echo:0')];
    return terminal([...launcher, ...start, ...window, ';', ...themeCommands, ...split], env);
  } finally {
    spawnSync('tmux', ['-L', dock, 'kill-server'], { env, stdio: 'ignore' });
  }
}

function closeEmptyTerminalTabs() {
  const result = spawnSync('tmux', ['-L', socket, 'list-windows', '-t', 'echo:',
    '-F', '#{window_id} #{window_panes} #{pane_start_command}'], { encoding: 'utf8' });
  if (result.status !== 0) return;
  for (const line of result.stdout.split('\n')) {
    const [target, count] = line.split(' ', 2);
    if (count === '1' && line.includes('ECHO_DOCK_VIEW=1') && line.includes(dockSocket)) {
      spawnSync('tmux', ['-L', socket, 'kill-window', '-t', target], { stdio: 'ignore' });
    }
  }
}

try {
  if (mode === '--help' || mode === '-h') {
    console.log(help);
  } else if (mode === '_dock-panel' && socket && dockSocket && /^@\d+$/.test(directory ?? '') && !extra.length) {
    process.exitCode = terminal(['-L', socket, ...splitDock(dockSocket, directory)]);
  } else if (mode === '_dock-cleanup' && socket && dockSocket && !directory) {
    closeEmptyTerminalTabs();
  } else if (mode === '_chat' && !extra.length && (!directory || directory === '--welcome')) {
    const { chat } = await import('./assistant.mjs');
    await chat({ welcome: directory === '--welcome' });
  } else {
    if (extra.length || (mode && !['shell', 'codex', 'assistant'].includes(mode))) {
      throw Error(help);
    }
    const args = workspaceTabArgs(mode || 'assistant', directory);
    if (socket) {
      process.exitCode = terminal(['-L', socket, 'new-window', '-t', 'echo:', ...args]);
    } else {
      process.exitCode = startWorkspace(mode || 'assistant', directory);
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
