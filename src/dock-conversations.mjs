import path from 'node:path';
import { workspaceDirectory, workspaceTabArgs } from './workspace-controls.mjs';

export function dockConversations(run) {
  return run(['list-windows', '-t', 'echo', '-F',
    '#{window_id}\t#{window_active}\t#{pane_id}\t#{pane_start_command}\t#{pane_current_path}'])
    .trimEnd().split('\n').flatMap(line => {
      const [id, active, pane, command, ...parts] = line.split('\t');
      if (!/^@\d+$/.test(id) || !parts.length) return [];
      const directory = parts.join('\t');
      const project = /\b_chat --project$/.test(command);
      return [{ id, pane, directory, active: active === '1', project,
        name: project ? path.basename(directory) || '/' : 'General' }];
    });
}

export function openDockConversation(run, directory, base) {
  const resolved = workspaceDirectory(directory, base);
  run(['wait-for', '-L', 'echo-open-chat']);
  try {
    const existing = dockConversations(run).find(tab => tab.project && tab.directory === resolved);
    if (existing) return run(['select-window', '-t', existing.id]);
    return run(['new-window', '-a', '-t', 'echo:{end}', ...workspaceTabArgs('assistant', resolved), '--project']);
  } finally {
    run(['wait-for', '-U', 'echo-open-chat']);
  }
}

export function reloadDockConversations(run, callerPane) {
  const tabs = dockConversations(run);
  if (!tabs.some(tab => !tab.project)) throw Error('The General conversation is unavailable.');
  // Restart the command's own pane last so it can issue all the other reloads.
  tabs.sort((a, b) => Number(a.pane === callerPane) - Number(b.pane === callerPane));
  for (const { pane, project } of tabs) {
    run(['respawn-pane', '-k', '-t', pane, 'echo-tui', '_chat', ...(project ? ['--project'] : [])]);
  }
}
