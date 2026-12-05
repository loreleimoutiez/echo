import { accessSync, constants, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { workspaceDirectory, workspaceTabArgs } from './workspace-controls.mjs';

export const workspaceActions = new Set([
  'where', 'browse', 'up', 'enter', 'open_shell', 'open_codex', 'list_sessions',
  'select_session', 'read_reply', 'read_prompt', 'draft_message', 'clarify',
]);

export function directoryExplorer(tmux, initialDirectory, favorites = () => []) {
  function resolve(value, base = initialDirectory) {
    const directory = workspaceDirectory(value, base);
    accessSync(directory, constants.R_OK | constants.X_OK);
    return directory;
  }

  return {
    resolve,
    list(value, offset = 0) {
      const directory = resolve(value);
      const entries = readdirSync(directory, { withFileTypes: true })
        .map(entry => ({
          name: entry.name,
          kind: entry.isDirectory() ? 'directory' : entry.isSymbolicLink() ? 'link' : 'file',
        }))
        .sort((a, b) => Number(a.kind !== 'directory') - Number(b.kind !== 'directory')
          || a.name.localeCompare(b.name));
      const size = 200;
      return {
        directory, parent: directory === '/' ? null : path.dirname(directory),
        roots: [...new Set([initialDirectory, homedir(), '/', ...favorites()])],
        entries: entries.slice(offset, offset + size),
        next: offset + size < entries.length ? offset + size : null,
      };
    },
    open(kind, value) {
      if (!['shell', 'codex'].includes(kind)) throw Error('Unknown tab type.');
      const directory = resolve(value);
      const pane = tmux(['new-window', '-d', '-a', '-P', '-F', '#{pane_id}', '-t', 'echo:{end}',
        ...workspaceTabArgs(kind, directory, initialDirectory)]).trim();
      if (!/^%\d+$/.test(pane)) throw Error('Could not locate the new pane.');
      return { pane, directory, kind };
    },
  };
}
