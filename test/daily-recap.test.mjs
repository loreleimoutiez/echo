import assert from 'node:assert/strict';
import test from 'node:test';
import { collectDailyRecaps } from '../src/daily-recap.mjs';
import { readWatchSummary } from '../src/watch-summary.mjs';

test('daily recap collects Codex replies independently and preserves unavailable tab details', async () => {
  const tabs = [
    { name: 'Website', directory: '/website' },
    { name: 'Client', directory: '/client' },
    { name: 'Backlog', directory: '/backlog' },
  ];
  const sent = new Map();
  const results = await collectDailyRecaps(tabs, {
    signal: new AbortController().signal, poll: 1, timeout: 10,
    send: (tab, prompt) => {
      sent.set(tab.name, prompt);
      return tab.name !== 'Client';
    },
    read: (tab, request) => tab.name === 'Website'
      ? readWatchSummary(`• ${request.start}\nShipped navigation. Tomorrow: check search.\n${request.end}`, request)
      : undefined,
  });
  assert.match(sent.get('Website'), /Daily handover.*steps when we resume/);
  assert.notEqual(sent.get('Website'), sent.get('Backlog'));
  assert.deepEqual(results, [
    { ...tabs[0], summary: 'Shipped navigation. Tomorrow: check search.' },
    { ...tabs[1], status: 'Composer unavailable or contains a draft' },
    { ...tabs[2], status: 'No reply before the deadline' },
  ]);
});
