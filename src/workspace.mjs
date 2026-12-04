import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { parseEnv } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { savedTheme, tmuxThemeCommands } from './theme.mjs';
import { clearEchoCopyMode, tmuxArgument, workspaceDirectory, workspaceTabArgs } from './workspace-controls.mjs';
import { captureWorkspace, restoreMainIndex, restoreWorkspace, restoredMainDirectory, savedWorkspace } from './workspace-restore.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const [mode, directory, ...extra] = process.argv.slice(2);
const socket = process.env.ECHO_TMUX_SOCKET;
const dockSocket = process.env.ECHO_DOCK_SOCKET;
const help = `Usage: echo-tui [shell|codex|assistant] [directory]
       echo-tui reload  (from a shell tab inside Echo)
       echo-tui --help

Echo workspace shortcuts (press Ctrl-b first)
  t     Open a shell in the current pane's directory
  C     Open native Codex in the current pane's directory
  e     Open Echo in the current pane's directory
  w     Choose a tab
  n/p   Next/previous tab
  ,     Rename the current tab (or right-click a tab and choose Rename)
  &     Close a tab
  Q/d   Leave Echo and keep tabs running
  X     Stop the workspace and all its tabs
  ?     List shortcuts

Click a tab in the tmux status bar to switch. In Echo, F5 or Workspace opens
the launcher, and F6 opens Echo Settings. From a shell, echo-tui shell, codex, or assistant can open tabs
in a different directory. Open Echo again to return to running tabs.`;

function terminal(args, env = process.env) {
  const result = spawnSync('tmux', args, { stdio: 'inherit', env });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function dataDirectory(project) {
  let directory = process.env.ECHO_DATA_DIR;
  for (const name of ['.env.local', '.env']) {
    const file = path.join(root, name);
    if (directory === undefined && existsSync(file)) directory = parseEnv(readFileSync(file, 'utf8')).ECHO_DATA_DIR;
  }
  return path.isAbsolute(directory || '') ? directory
    : directory ? path.resolve(workspaceDirectory(project), directory) : path.join(root, '.data');
}

function initialTheme(project) {
  let database;
  try {
    const file = path.join(dataDirectory(project), 'echo.sqlite');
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

const dockColumns = 80;
const minimumDockColumns = 24;

function preferredDockWidth(file) {
  if (!file || !existsSync(file)) return dockColumns;
  try {
    const columns = Number(readFileSync(file, 'utf8'));
    if (Number.isSafeInteger(columns) && columns >= minimumDockColumns) return columns;
  } catch {
    // Use the default if the layout preference cannot be read.
  }
  return dockColumns;
}

function saveDockWidth(file, columns) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temporary = `${file}.${process.pid}`;
  writeFileSync(temporary, String(columns), { mode: 0o600 });
  renameSync(temporary, file);
}

function splitDock(name, target) {
  return ['split-window', '-d', '-h', '-l', String(dockColumns), '-t', target, ...dockClient(name, true)];
}

function ensureDockPanel(socket, dock, target) {
  const run = args => spawnSync('tmux', ['-L', socket, ...args], { encoding: 'utf8' });
  const lock = ['-w', '-t', target, '@echo_dock_initializing'];
  if (run(['set-option', '-o', ...lock, '1']).status !== 0) return 0;
  try {
    const panes = run(['list-panes', '-t', target, '-F', '#{pane_start_command}']);
    if (panes.status !== 0) return 0;
    const starts = panes.stdout.split('\n');
    if (starts.some(command => command.startsWith('echo-tui _chat') ||
        (command.includes(dock) && command.includes('attach-session')))) return 0;
    const status = terminal(['-L', socket, ...splitDock(dock, target)]);
    if (status === 0 && process.env.ECHO_TMUX_SOCKET === socket) resizeDock();
    return status;
  } finally {
    run(['set-option', '-u', ...lock]);
  }
}

function startWorkspace(mode, directory) {
  const interactive = process.stdin.isTTY && process.stdout.isTTY;
  const namespace = createHash('sha256').update(JSON.stringify([
    root, process.env.ECHO_DATA_DIR ? path.resolve(process.env.ECHO_DATA_DIR) : '',
  ])).digest('hex').slice(0, 24);
  const name = `echo-${interactive ? namespace : randomUUID()}`;
  const workspaceExists = () => spawnSync('tmux', ['-L', name, 'has-session', '-t', '=echo'],
    { stdio: 'ignore' }).status === 0;
  const features = /^(truecolor|24bit)$/i.test(process.env.COLORTERM ?? '') ? ['-T', 'RGB'] : [];
  const themeCommands = tmuxThemeCommands(initialTheme(directory));
  let args = workspaceTabArgs(mode, directory);
  const env = { ...process.env, ECHO_TMUX_SOCKET: name, TMUX: '' };
  const dock = interactive ? `${name}-dock` : undefined;
  const start = ['new-session', '-s', 'echo'];
  const launcher = [...features, '-L', name, '-f', path.join(root, 'workspace.tmux.conf')];

  if (!dock) {
    if (mode === 'codex') delete env.ECHO_CHAT_API_KEY;
    return terminal([...launcher, ...start, ...args, ';', ...themeCommands,
      ';', 'set-option', '-g', 'exit-unattached', 'on',
    ], env);
  }
  env.ECHO_DOCK_SOCKET = dock;
  const snapshot = path.join(dataDirectory(directory), `workspace-${namespace}.json`);
  env.ECHO_DOCK_WIDTH_FILE = snapshot.replace(/\.json$/, '.dock-width');
  const serverPid = () => spawnSync('tmux', ['-L', name, 'display-message', '-p', '-t', 'echo:', '#{pid}'],
    { encoding: 'utf8' }).stdout?.trim();
  const stopDock = () => spawnSync('tmux', ['-L', dock, 'kill-server'], { env, stdio: 'ignore' });
  function attachWorkspace() {
    const pid = serverPid();
    const marker = spawnSync('tmux', ['-L', name, 'show-options', '-qv', '-t', 'echo:', '@echo_snapshot_watcher'],
      { encoding: 'utf8' }).stdout?.trim();
    if (/^\d+$/.test(pid ?? '') && !marker) {
      const watcher = spawn(process.execPath, [fileURLToPath(import.meta.url), '_snapshot-workspace', snapshot, pid],
        { detached: true, env, stdio: 'ignore' });
      watcher.on('error', () => {});
      watcher.unref();
    }
    try {
      return terminal([...features, '-L', name, 'attach-session', '-t', '=echo'], env);
    } finally {
      if (!workspaceExists()) stopDock();
      else captureWorkspace(name, dock, snapshot, serverPid());
    }
  }
  if (workspaceExists()) {
    if (mode !== 'assistant' || directory) {
      const status = terminal(['-L', name, 'new-window', '-t', 'echo:', ...args], env);
      if (status !== 0) return status;
    }
    return attachWorkspace();
  }
  const saved = savedWorkspace(snapshot);
  const restore = saved.tabs.length > 0 || Number.isSafeInteger(saved.mainIndex);
  const mainDirectory = restoredMainDirectory(saved, directory);
  const requested = restore && (mode !== 'assistant' || directory) ? args : undefined;
  if (restore) {
    args = workspaceTabArgs('assistant', mainDirectory);
    if (typeof saved.mainName === 'string') args[3] = tmuxArgument(saved.mainName);
  }
  const dockExists = spawnSync('tmux', ['-L', dock, 'has-session', '-t', '=echo'], { stdio: 'ignore' }).status === 0;
  const status = dockExists ? 0 : terminal([
    '-L', dock, '-f', '/dev/null', ...start, '-d', ...workspaceTabArgs('assistant', mainDirectory), '--welcome',
    ';', 'set-option', '-t', 'echo', 'status', 'off',
    ';', 'set-option', '-t', 'echo', 'prefix', 'None',
    ';', ...themeCommands,
  ], env);
  if (status !== 0) return status;
  if (mode === 'codex') delete env.ECHO_CHAT_API_KEY;
  const showMain = restore || mode === 'assistant';
  const window = showMain ? [...args.slice(0, 4), ...dockClient(dock)] : args;
  const started = terminal([...launcher, ...start, '-d', ...window, ';', ...themeCommands], env);
  if (started !== 0) {
    if (workspaceExists()) return attachWorkspace();
    if (!dockExists) stopDock();
    return started;
  }
  if (!showMain) ensureDockPanel(name, dock, 'echo:0');
  if (restore) {
    if (!Number.isSafeInteger(saved.mainIndex)) {
      const occupied = new Set(saved.tabs.map(tab => tab?.index));
      saved.mainIndex = 0;
      while (occupied.has(saved.mainIndex)) saved.mainIndex++;
    }
    restoreWorkspace(name, saved, restoreMainIndex(name, saved));
  }
  if (requested) terminal(['-L', name, 'new-window', '-t', 'echo:', ...requested], env);
  return attachWorkspace();
}

function swapTab(socketPath, source, direction) {
  const result = spawnSync('tmux', ['-S', socketPath, 'list-windows', '-t', '=echo', '-F', '#{window_id} #{window_active}'],
    { encoding: 'utf8' });
  if (result.status !== 0) return;
  const windows = result.stdout.trim().split('\n').map(line => line.split(' '));
  const index = windows.findIndex(([id]) => id === source);
  if (index < 0) return;
  const neighbor = windows[index + (direction === 'left' ? -1 : 1)]?.[0];
  if (!neighbor) return;
  const active = windows.find(([, selected]) => selected === '1')?.[0];
  const keepFocus = active ? [';', 'select-window', '-t', active] : [];
  terminal(['-S', socketPath, 'swap-window', '-d', '-s', source, '-t', neighbor, ...keepFocus]);
}

function resizeDock(action) {
  const result = spawnSync('tmux', ['-L', socket, 'list-panes', '-t', 'echo:', '-F',
    '#{pane_id} #{pane_width} #{pane_height} #{window_width} #{pane_start_command}'], { encoding: 'utf8' });
  if (result.status !== 0) return;
  const view = result.stdout.split('\n').find(line => line.includes(dockSocket) && line.includes('attach-session'));
  const size = view?.match(/^(%\d+) (\d+) (\d+) (\d+) /);
  if (!size) return;
  const [, pane, paneWidth, paneHeight, windowWidth] = size;
  let columns = Number(paneWidth);
  if (action !== 'sync' && view.includes('ECHO_DOCK_VIEW=1')) {
    const width = Number(windowWidth);
    const maximum = Math.max(1, width - Math.min(28, Math.floor(width / 2)) - 1);
    let file = process.env.ECHO_DOCK_WIDTH_FILE;
    if (!file) {
      // Workspaces already running when Echo reloads lack the width file setting.
      const project = spawnSync('tmux', ['-L', socket, 'display-message', '-p', '-t', 'echo:', '#{session_path}'],
        { encoding: 'utf8' }).stdout?.trim();
      file = path.join(dataDirectory(project), `workspace-${socket.slice(5)}.dock-width`);
    }
    const preferred = action === 'save' ? Math.max(minimumDockColumns, Math.min(columns, maximum))
      : preferredDockWidth(file);
    if (action === 'save') saveDockWidth(file, preferred);
    const desired = Math.min(preferred, maximum);
    if (columns !== desired) {
      const resized = spawnSync('tmux', ['-L', socket, 'resize-pane', '-t', pane, '-x', String(desired)],
        { stdio: 'ignore' });
      if (resized.status === 0) columns = desired;
    }
  }
  spawnSync('tmux', ['-L', dockSocket, 'resize-window', '-t', 'echo:', '-x', String(columns), '-y', paneHeight],
    { stdio: 'ignore' });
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
  } else if (mode === 'reload' && !directory) {
    if (!socket || !dockSocket) throw Error('Run echo-tui reload from a shell tab inside the Echo workspace.');
    clearEchoCopyMode(socket, dockSocket);
    const status = terminal(['-L', socket, 'source-file', path.join(root, 'workspace.tmux.conf')]);
    process.exitCode = status || terminal(['-L', dockSocket, 'respawn-pane', '-k', '-t', 'echo:', 'echo-tui', '_chat']);
  } else if (mode === '_snapshot-workspace' && socket && dockSocket && path.isAbsolute(directory ?? '')
      && extra.length === 1 && /^\d+$/.test(extra[0])) {
    const capture = () => captureWorkspace(socket, dockSocket, directory, extra[0]);
    const marker = spawnSync('tmux', ['-L', socket, 'set-option', '-o', '-t', 'echo:', '@echo_snapshot_watcher',
      String(process.pid)], { stdio: 'ignore' });
    if (marker.status === 0 && capture()) {
      const timer = setInterval(() => {
        if (!capture()) clearInterval(timer);
      }, 1500);
    }
  } else if (mode === '_swap-tab' && path.isAbsolute(directory ?? '') && extra.length === 2
      && /^@\d+$/.test(extra[0]) && ['left', 'right'].includes(extra[1])) {
    swapTab(directory, ...extra);
  } else if (mode === '_dock-panel' && socket && dockSocket && /^@\d+$/.test(directory ?? '') && !extra.length) {
    process.exitCode = ensureDockPanel(socket, dockSocket, directory);
  } else if (mode === '_dock-resize' && socket && dockSocket && !extra.length && (!directory || ['sync', 'save'].includes(directory))) {
    resizeDock(directory);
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
