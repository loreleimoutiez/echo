import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { parseEnv } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { savedTheme, tmuxThemeCommands } from './theme.mjs';
import { dockConversations, openDockConversation, reloadDockConversations } from './dock-conversations.mjs';
import { clearEchoCopyMode, tmuxArgument, workspaceDirectory, workspaceTabArgs } from './workspace-controls.mjs';
import { captureWorkspace, restoreMainIndex, restoreWorkspace, restoredMainDirectory, savedWorkspace } from './workspace-restore.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const [mode, directory, ...extra] = process.argv.slice(2);
const socket = process.env.ECHO_TMUX_SOCKET;
const dockSocket = process.env.ECHO_DOCK_SOCKET;
const help = `Usage: echo-tui [shell|codex|assistant] [directory]
       echo-tui configure {openrouter|voice|codex}
       echo-tui reload  (from a shell tab inside Echo)
       echo-tui remote [port | --tailscale | --revoke]  (from a shell tab inside Echo)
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

function dockCommand(dock, args) {
  const result = spawnSync('tmux', ['-L', dock, ...args], { encoding: 'utf8' });
  if (result.status !== 0) throw Error(result.stderr?.trim() || 'Could not open the Echo conversation.');
  return result.stdout;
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

function ensureFullEchoView(workspace, dock) {
  const run = args => spawnSync('tmux', ['-L', workspace, ...args], { encoding: 'utf8' });
  if (run(['wait-for', '-L', 'echo-full-view']).status !== 0) return;
  try {
    const panes = run(['list-panes', '-s', '-t', 'echo:', '-F', '#{pane_start_command}']);
    if (panes.status !== 0 || panes.stdout.split('\n').some(command =>
      command.includes(dock) && command.includes('attach-session') && !command.includes('ECHO_DOCK_VIEW=1'))) return;
    run(['new-window', '-d', '-a', '-t', 'echo:{end}', '-n', 'Echo', ...dockClient(dock)]);
  } finally {
    run(['wait-for', '-U', 'echo-full-view']);
  }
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
    ensureFullEchoView(name, dock);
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
    if (mode === 'assistant' && directory) {
      openDockConversation(args => dockCommand(dock, args), directory);
    } else if (mode !== 'assistant') {
      const status = terminal(['-L', name, 'new-window', '-a', '-t', 'echo:{end}', ...args], env);
      if (status !== 0) return status;
    }
    return attachWorkspace();
  }
  const saved = savedWorkspace(snapshot);
  const restore = saved.tabs.length > 0 || Number.isSafeInteger(saved.mainIndex);
  const mainDirectory = restoredMainDirectory(saved, directory);
  const requested = mode !== 'assistant' || (restore && directory) ? args : undefined;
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
  const window = [...workspaceTabArgs('assistant', mainDirectory).slice(0, 4), ...dockClient(dock)];
  if (restore) window[3] = args[3];
  const started = terminal([...launcher, ...start, '-d', ...window, ';', ...themeCommands], env);
  if (started !== 0) {
    if (workspaceExists()) return attachWorkspace();
    if (!dockExists) stopDock();
    return started;
  }
  if (restore) {
    if (!dockExists && Array.isArray(saved.chatDirectories)) {
      for (const project of saved.chatDirectories) {
        if (typeof project !== 'string') continue;
        try {
          dockCommand(dock, ['new-window', '-d', '-t', 'echo:',
            ...workspaceTabArgs('assistant', project), '--project']);
        } catch { /* Skip folders that are no longer available. */ }
      }
      if (typeof saved.activeChatDirectory === 'string') {
        try {
          const tab = dockConversations(args => dockCommand(dock, args))
            .find(item => item.project && item.directory === saved.activeChatDirectory);
          if (tab) dockCommand(dock, ['select-window', '-t', tab.id]);
        } catch { /* General remains available. */ }
      }
    }
    if (!Number.isSafeInteger(saved.mainIndex)) {
      const occupied = new Set(saved.tabs.map(tab => tab?.index));
      saved.mainIndex = 0;
      while (occupied.has(saved.mainIndex)) saved.mainIndex++;
    }
    restoreWorkspace(name, saved, restoreMainIndex(name, saved));
  }
  if (requested && mode === 'assistant') {
    openDockConversation(args => dockCommand(dock, args), directory);
  } else if (requested) terminal(['-L', name, 'new-window', '-a', '-t', 'echo:{end}', ...requested], env);
  return attachWorkspace();
}

function swapTab(socketPath, source, direction) {
  const result = spawnSync('tmux', ['-S', socketPath, 'list-windows', '-t', '=echo', '-f', '#{==:#{E:@echo_protected_window},0}', '-F', '#{window_id} #{window_active}'],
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
    const step = { wider: 5, narrower: -5, save: 0 }[action];
    const preferred = step === undefined ? preferredDockWidth(file)
      : Math.max(minimumDockColumns, Math.min(columns + step, maximum));
    if (step === 0 || (step !== undefined && preferred !== columns)) saveDockWidth(file, preferred);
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
  } else if (mode === 'configure' && !extra.length) {
    const result = spawnSync('bash', [path.join(root, 'src', 'optional-setup.sh'), directory ?? ''], { stdio: 'inherit' });
    process.exitCode = result.status ?? 1;
  } else if (mode === '_clipboard' && !directory) {
    const { copyToDesktop } = await import('./clipboard.mjs');
    process.exitCode = copyToDesktop(readFileSync(0, 'utf8')) ? 0 : 1;
  } else if (mode === '_clipboard-paste' && /^%\d+$/.test(extra[0] ?? '') && extra.length === 1 && path.isAbsolute(directory)) {
    const { readDesktopClipboard } = await import('./clipboard.mjs');
    const data = readDesktopClipboard();
    const target = extra[0];
    const buffer = 'echo-clipboard-' + randomUUID();
    const tmux = args => spawnSync('tmux', ['-S', directory, ...args], { input: data });
    if (data?.length) {
      if (tmux(['load-buffer', '-b', buffer, '-']).status !== 0
        || tmux(['paste-buffer', '-d', '-p', '-b', buffer, '-t', target]).status !== 0) {
        tmux(['delete-buffer', '-b', buffer]);
        throw Error('Could not paste the desktop clipboard.');
      }
    } else if (data === undefined) {
      tmux(['paste-buffer', '-p', '-t', target]);
    }
  } else if (mode === 'remote' && !extra.length) {
    if (!socket) throw Error('Run echo-tui remote from a shell tab inside the Echo workspace.');
    const { forgetRemoteDevices, startRemoteListener } = await import('./remote-listener.mjs');
    if (directory === '--revoke') {
      const general = dockSocket ? dockConversations(args => dockCommand(dockSocket, args)).find(tab => !tab.project)?.directory
        : process.cwd();
      if (!general) throw Error('The General conversation is unavailable.');
      forgetRemoteDevices(dataDirectory(general), socket);
    } else {
      const share = directory === '--tailscale';
      await startRemoteListener(socket, dockSocket, share ? '4175' : directory, dataDirectory, initialTheme, share);
    }
  } else if (mode === 'reload' && !directory) {
    if (!socket || !dockSocket) throw Error('Run echo-tui reload from a shell tab inside the Echo workspace.');
    clearEchoCopyMode(socket, dockSocket);
    const status = terminal(['-L', socket, 'source-file', path.join(root, 'workspace.tmux.conf')]);
    if (status === 0) {
      ensureFullEchoView(socket, dockSocket);
      reloadDockConversations(args => dockCommand(dockSocket, args));
    }
    process.exitCode = status;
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
  } else if (mode === '_dock-resize' && socket && dockSocket && !extra.length && (!directory || ['sync', 'save', 'wider', 'narrower'].includes(directory))) {
    resizeDock(directory);
  } else if (mode === '_dock-cleanup' && socket && dockSocket && !directory) {
    closeEmptyTerminalTabs();
  } else if (mode === '_open-chat' && dockSocket && !extra.length) {
    openDockConversation(args => dockCommand(dockSocket, args), directory);
    if (socket) resizeDock('sync');
  } else if (mode === '_step-tab' && socket && ['next', 'previous'].includes(directory) && !extra.length) {
    const listed = spawnSync('tmux', ['-L', socket, 'list-windows', '-t', 'echo:',
      '-f', '#{==:#{E:@echo_protected_window},0}', '-F', '#{window_id} #{window_active}'], { encoding: 'utf8' });
    const tabs = (listed.stdout ?? '').trim().split('\n').filter(Boolean).map(row => row.split(' '));
    if (tabs.length > 1) {
      const active = tabs.findIndex(([, selected]) => selected === '1');
      const step = directory === 'next' ? 1 : -1;
      const [target] = tabs[(active + step + tabs.length) % tabs.length];
      terminal(['-L', socket, 'select-window', '-t', target]);
    }
  } else if (mode === '_chat-menu' && socket && dockSocket && directory && extra.length <= 1) {
    const target = extra[0];
    const chats = dockConversations(args => dockCommand(dockSocket, args));
    const visible = target ? chats.filter(tab => target === 'echo' + tab.id && tab.project) : chats;
    const projectCount = visible.filter(chat => chat.project).length;
    const menu = visible.flatMap(chat => {
      const label = chat.name.replace(/[\x00-\x1f#]/g, ' ');
      const key = (chat.project ? 'echo' : 'general') + chat.id;
      const select = ['Switch to ' + label, chat.project ? '' : 'g',
        'run-shell -b "echo-tui _select-chat ' + key + '"'];
      if (!chat.project) return select;
      const close = [projectCount === 1 ? 'Close project chat' : 'Close ' + label,
        projectCount === 1 || chat.active ? 'x' : '',
        'run-shell -b "echo-tui _close-chat ' + key + '"'];
      return [...select, ...close];
    });
    if (menu.length) terminal(['-L', socket, 'display-menu', '-O', '-c', directory, '-T', 'Echo conversation',
      '-x', 'R', '-y', 'S', ...menu]);
  } else if (['_select-chat', '_close-chat'].includes(mode) && dockSocket
      && /^(?:echo|general)@\d+$/.test(directory ?? '') && !extra.length) {
    const target = directory.slice(directory.indexOf('@'));
    if (mode === '_close-chat') {
      const chat = dockConversations(args => dockCommand(dockSocket, args)).find(tab => tab.id === target);
      if (chat?.project) dockCommand(dockSocket, ['kill-window', '-t', target]);
    } else {
      dockCommand(dockSocket, ['select-window', '-t', target]);
    }
    if (socket) resizeDock('sync');
  } else if (mode === '_chat' && !extra.length && (!directory || ['--welcome', '--project'].includes(directory))) {
    const { chat } = await import('./assistant.mjs');
    await chat({ welcome: directory === '--welcome', project: directory === '--project' });
  } else {
    if (extra.length || (mode && !['shell', 'codex', 'assistant'].includes(mode))) {
      throw Error(help);
    }
    const args = workspaceTabArgs(mode || 'assistant', directory);
    if (socket && dockSocket && mode === 'assistant') {
      openDockConversation(args => dockCommand(dockSocket, args), directory);
      resizeDock('sync');
    } else if (socket) {
      process.exitCode = terminal(['-L', socket, 'new-window', '-a', '-t', 'echo:{end}', ...args]);
    } else {
      process.exitCode = startWorkspace(mode || 'assistant', directory);
    }
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
