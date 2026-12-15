import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { homedir } from 'node:os';
import { dockConversations } from './dock-conversations.mjs';
import { tmuxArgument, workspaceDirectory, workspaceTabArgs } from './workspace-controls.mjs';

const uuid = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const sessionId = new RegExp(`^${uuid}$`, 'i');
const writerLockId = new RegExp(`/thread-writer-locks/(${uuid})\\.lock$`, 'i');
const rolloutId = new RegExp(`/rollout-[^/]+?-(${uuid})(?:_${uuid})?\\.jsonl$`, 'i');

export function codexResumeId(command) {
  return new RegExp(`\\bcodex resume ["']?(${uuid})["']?(?: |$)`, 'i').exec(command)?.[1];
}

export function codexSessionRollouts(id, home = process.env.CODEX_HOME || path.join(homedir(), '.codex')) {
  if (!sessionId.test(id ?? '')) return [];
  const root = path.join(home, 'sessions');
  try {
    return readdirSync(root, { withFileTypes: true, recursive: true })
      .filter(entry => entry.isFile() && rolloutId.exec('/' + entry.name)?.[1]?.toLowerCase() === id.toLowerCase())
      .flatMap(entry => {
        const file = path.join(entry.parentPath, entry.name);
        try { return [{ file, updated: statSync(file).mtimeMs }]; } catch { return []; }
      })
      .sort((a, b) => b.updated - a.updated).map(entry => entry.file);
  } catch {
    return [];
  }
}

function tmux(socket, args) {
  return spawnSync('tmux', ['-L', socket, ...args], { encoding: 'utf8' });
}

function procFile(filename) {
  try { return readFileSync(filename, 'utf8'); } catch { return ''; }
}

export function codexProcess(pid) {
  const pending = [pid];
  const seen = new Set();
  let processPid;
  while (pending.length && seen.size < 128) {
    const current = pending.shift();
    if (seen.has(current)) continue;
    seen.add(current);
    const args = procFile(`/proc/${current}/cmdline`).split('\0');
    const command = path.basename(args[0]);
    if (command === 'codex' || (command === 'node' && path.basename(args[1] || '') === 'codex')) {
      processPid ??= current;
      const locks = new Set();
      const rollouts = new Map();
      try {
        for (const fd of readdirSync(`/proc/${current}/fd`)) {
          try {
            const file = readlinkSync(`/proc/${current}/fd/${fd}`);
            const lock = writerLockId.exec(file)?.[1];
            if (lock) {
              locks.add(lock.toLowerCase());
              continue;
            }
            const rollout = rolloutId.exec(file)?.[1];
            if (rollout) {
              const flags = /^flags:\s+([0-7]+)/m.exec(procFile(`/proc/${current}/fdinfo/${fd}`))?.[1];
              if (flags && (Number.parseInt(flags, 8) & 3) !== 0) rollouts.set(rollout.toLowerCase(), file);
            }
          } catch { /* Codex may close this descriptor while we read it. */ }
        }
      } catch { /* The process may exit during discovery. */ }
      const ids = new Set([...rollouts.keys(), ...locks]);
      if (ids.size === 1) {
        const [id] = ids;
        return { detected: true, processPid: current, id, rollout: rollouts.get(id), observed: true };
      }
      const resume = args.indexOf('resume');
      if (resume >= 0) {
        const id = args.slice(resume + 1).find(value => sessionId.test(value));
        if (id) return { detected: true, processPid: current, id };
      }
    }
    try {
      for (const task of readdirSync(`/proc/${current}/task`)) {
        const children = procFile(`/proc/${current}/task/${task}/children`).match(/\d+/g) || [];
        pending.push(...children);
      }
    } catch { /* The process may exit during discovery. */ }
  }
  return { detected: Boolean(processPid), processPid };
}

export function savedWorkspace(file) {
  try {
    const saved = JSON.parse(readFileSync(file, 'utf8'));
    if (saved.version === 1 && Array.isArray(saved.tabs)) return saved;
  } catch { /* Start with an empty workspace if the snapshot is unavailable. */ }
  return { tabs: [] };
}

export function savedTabArgs(tab, base) {
  const args = workspaceTabArgs(tab.mode, tab.directory, base);
  const exact = tab.mode === 'codex' && sessionId.test(tab.id ?? '');
  if (tab.mode !== 'codex' || exact) args[3] = tmuxArgument(tab.name);
  if (tab.mode === 'codex') args.push('resume', ...(exact ? [tab.id] : []));
  return args;
}

function restoreTabOutline(socket, target, outline) {
  if (/^(?:#[0-9a-f]{6}|violet|green|blue|rose|gold)$/i.test(outline ?? '')) {
    tmux(socket, ['set-option', '-w', '-t', target, '@echo_tab_outline', outline]);
  }
}

export function restoreWorkspace(socket, saved, mainIndex) {
  restoreTabOutline(socket, `echo:${mainIndex}`, saved.mainOutline);
  for (const tab of saved.tabs) {
    if (!tab || typeof tab.name !== 'string' || typeof tab.directory !== 'string' ||
        !['assistant', 'shell', 'codex'].includes(tab.mode) || !Number.isSafeInteger(tab.index) || tab.index < 0) continue;
    try {
      const args = savedTabArgs(tab);
      const index = tab.index === mainIndex ? 'echo:' : `echo:${tab.index}`;
      const result = tmux(socket, ['new-window', '-d', '-P', '-F', '#{window_id}', '-t', index, ...args]);
      const id = result.stdout?.trim();
      if (result.status === 0 && /^@\d+$/.test(id)) restoreTabOutline(socket, id, tab.outline);
    } catch { /* Skip folders that are no longer available. */ }
  }
  if (Number.isSafeInteger(saved.active)) tmux(socket, ['select-window', '-t', `echo:${saved.active}`]);
}

export function captureWorkspace(socket, dock, file, serverPid) {
  const result = tmux(socket, ['list-panes', '-s', '-t', 'echo:', '-F',
    '#{pid}\t#{window_index}\t#{window_active}\t#{pane_pid}\t#{pane_current_command}\t#{pane_start_command}\t#{window_name}\t#{@echo_tab_outline}\t#{pane_id}\t#{pane_current_path}']);
  if (result.status !== 0 || !result.stdout.startsWith(serverPid + '\t')) return false;
  const previous = savedWorkspace(file);
  const previousIds = new Map(previous.serverPid === serverPid
    ? previous.tabs.filter(tab => tab?.sessionProcess && sessionId.test(tab.id ?? '')).map(tab => [tab.sessionProcess, tab.id])
    : []);
  const entries = new Map();
  let active;
  let mainDirectory;
  let mainIndex;
  let mainName;
  let mainOutline;
  for (const line of result.stdout.trimEnd().split('\n')) {
    const [, indexText, selected, pid, command, start, name, outline, pane, ...directoryParts] = line.split('\t');
    if (!/^\d+$/.test(pid ?? '') || start.includes('echo-tui remote --tailscale')) continue;
    const index = Number(indexText);
    const directory = directoryParts.join('\t');
    if (selected === '1') active = index;
    if (start.includes(dock) && start.includes('attach-session')) {
      if (!start.includes('ECHO_DOCK_VIEW=1')) {
        mainDirectory = directory;
        mainIndex = index;
        mainName = name;
        mainOutline = outline || undefined;
      }
      continue;
    }
    if (entries.has(index)) continue;
    const codex = codexProcess(pid);
    const mode = codex.detected || command === 'codex' || /^env -u ECHO_CHAT_API_KEY codex(?: |$)/.test(start)
      ? 'codex' : start.includes('echo-tui _chat') ? 'assistant' : 'shell';
    const explicit = codexResumeId(start);
    const stat = codex.processPid ? procFile(`/proc/${codex.processPid}/stat`) : '';
    const started = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
    const sessionProcess = started && /^%\d+$/.test(pane) ? `${pane}:${codex.processPid}:${started}` : undefined;
    const id = codex.observed ? codex.id : previousIds.get(sessionProcess) ?? codex.id ?? explicit;
    entries.set(index, { index, mode, name, directory, id, sessionProcess, outline: outline || undefined });
  }
  let chatDirectories;
  let activeChatDirectory;
  if (mainDirectory) {
    const tabs = dockConversations(args => tmux(dock, args).stdout || '');
    mainDirectory = tabs.find(tab => !tab.project)?.directory ?? mainDirectory;
    chatDirectories = tabs.filter(tab => tab.project).map(tab => tab.directory);
    activeChatDirectory = tabs.find(tab => tab.project && tab.active)?.directory;
  }
  const snapshot = JSON.stringify({ version: 1, serverPid, mainDirectory, mainIndex, mainName, mainOutline, active,
    tabs: [...entries.values()], chatDirectories, activeChatDirectory });
  try {
    if (existsSync(file) && JSON.stringify(previous) === snapshot) return true;
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temporary = file + '.' + process.pid + '.tmp';
    writeFileSync(temporary, snapshot, { mode: 0o600 });
    renameSync(temporary, file);
  } catch {
    // A read-only data directory should not interrupt live sessions.
  }
  return true;
}

export function restoredMainDirectory(saved, fallback) {
  try { return workspaceDirectory(saved.mainDirectory || fallback); }
  catch { return workspaceDirectory(fallback); }
}

export function restoreMainIndex(socket, saved) {
  const index = saved.mainIndex;
  if (Number.isSafeInteger(index) && index > 0) tmux(socket, ['move-window', '-t', `echo:${index}`]);
  return Number.isSafeInteger(index) ? index : 0;
}
