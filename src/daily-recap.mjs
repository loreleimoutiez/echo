import { setTimeout as delay } from 'node:timers/promises';
import { codexActivityLabel } from './codex-voice.mjs';
import { prepareWatchSummary } from './watch-summary.mjs';

export async function collectDailyRecaps(tabs, { send, read, activity, onProgress, signal, timeout = 90000, poll = 1000 }) {
  signal.throwIfAborted();
  const pending = new Map();
  const results = tabs.map(({ name, directory }) => ({ name, directory }));
  tabs.forEach((tab, index) => {
    const request = prepareWatchSummary(
      'Give a short end-of-day recap of the work in this conversation. Cover what we did today, unresolved blockers, '
      + 'and the first practical steps for tomorrow. Use at most 120 words and the language of this conversation. '
      + 'Base the recap only on this conversation. Do not run tools, change files, or include credentials.',
    );
    try {
      if (send(tab, request.prompt)) pending.set(index, { tab, request });
      else results[index].status = activity ? codexActivityLabel[activity(tab)] : 'Composer unavailable or contains a draft';
    } catch {
      results[index].status = 'Could not reach this Codex tab';
    }
  });
  onProgress?.(pending.size, tabs.length);
  const deadline = Date.now() + timeout;
  while (pending.size && Date.now() < deadline) {
    await delay(Math.min(poll, Math.max(1, deadline - Date.now())), undefined, { signal });
    for (const [index, { tab, request }] of pending) {
      try {
        const summary = read(tab, request);
        if (!summary) continue;
        results[index].summary = summary;
      } catch {
        results[index].status = 'Codex tab closed or could not be read';
      }
      pending.delete(index);
    }
    onProgress?.(pending.size, tabs.length);
  }
  for (const index of pending.keys()) results[index].status = 'No reply before the deadline';
  return results;
}
