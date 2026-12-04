import { spawnSync } from 'node:child_process';
import { realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

export const maxVoiceVolume = 300;

export function parseVoiceVolume(value) {
  if (!/^\d{1,3}$/.test(value)) return;
  const percent = Number(value);
  if (percent <= maxVoiceVolume) return percent;
}

export const resetPhrase = 'RESET CONVERSATIONS';
export const resetWarning = 'Permanently delete ALL Echo conversations in every directory, including transcripts, summaries, and conversation metadata? Memories, settings, project context, and native Codex sessions are kept.';
export const resetInstruction = `Type ${resetPhrase} and press Enter. Escape cancels.`;

export function confirmConversationReset(store, confirmation) {
  if (confirmation !== resetPhrase) return false;
  store.resetConversations();
  return true;
}

const tabs = {
  shell: { title: 'Shell', command: [] },
  codex: { title: 'Codex', command: ['env', '-u', 'ECHO_CHAT_API_KEY', 'codex'] },
  assistant: { title: 'Echo', command: ['echo-tui', '_chat'] },
};

export function workspaceDirectory(directory, base = process.cwd()) {
  const expanded = directory === '~' ? homedir()
    : directory?.startsWith('~/') ? path.join(homedir(), directory.slice(2)) : directory || base;
  const cwd = realpathSync(path.resolve(base, expanded));
  if (!statSync(cwd).isDirectory()) throw Error('Choose a directory.');
  return cwd;
}

// tmux expands formats in -c and recognizes a trailing semicolon as a separator.
export const tmuxArgument = value => value.replace(/;$/, '\\;');
export const tmuxDirectory = cwd => tmuxArgument(cwd.replaceAll('#', '##'));

export function workspaceTabArgs(mode, directory, base = process.cwd()) {
  const { title, command } = tabs[mode];
  return ['-c', tmuxDirectory(workspaceDirectory(directory, base)), '-n', title, ...command];
}

export function clearEchoCopyMode(socket, dock) {
  if (!socket || !dock) return;
  const run = (...args) => spawnSync('tmux', ['-L', socket, ...args], { encoding: 'utf8' });
  const panes = run('list-panes', '-s', '-t', 'echo:', '-F', '#{pane_id}\t#{pane_mode}\t#{pane_start_command}');
  if (panes.status !== 0) return;
  for (const line of panes.stdout.split('\n')) {
    const [pane, mode, command] = line.split('\t');
    if (mode === 'copy-mode' && command.includes(dock) && command.includes('attach-session')) {
      run('send-keys', '-t', pane, '-X', 'cancel');
    }
  }
}
