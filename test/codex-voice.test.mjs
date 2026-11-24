import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { codexComposerReady, createCodexVoice, lastCodexReply } from '../src/codex-voice.mjs';

test('voice opens the matching favorite, previews a dictated message, confirms and reads from that specific tab', async () => {
  const tab = { id: '@2', pane: '%4', name: 'Codex', directory: '/work/Echo' };
  const tabs = [];
  const sent = [];
  const voice = createCodexVoice({
    cwd: '/home/user',
    favorites: () => [tab.directory],
    tabs: () => tabs,
    open: directory => {
      assert.equal(directory, tab.directory);
      tabs.push(tab);
      return tab.id;
    },
    send: (selected, message) => { sent.push([selected, message]); return true; },
    read: selected => selected.id === tab.id ? 'Exact Codex reply' : undefined,
    summarize: reply => 'Summary of ' + reply,
  });
  const ask = text => voice.handle(text, new AbortController().signal);
  assert.match(await ask('Ouvre Codex dans mon projet Echo'), /Codex ouvert dans \/work\/Echo/);
  assert.match(await ask('Demande-lui où on en est'), /où on en est/);
  assert.deepEqual(sent, []);
  assert.match(await ask('Corrige en Où en est le moteur ?'), /Où en est le moteur/);
  assert.match(await ask('Confirme'), /envoyé/);
  assert.deepEqual(sent, [[tab, 'Où en est le moteur ?']]);
  assert.equal(await ask('Lis-moi la dernière réponse de Codex'), 'Exact Codex reply');
  assert.equal(await ask('Résume-moi où on en est'), 'Summary of Exact Codex reply');
  assert.equal(await ask('Ça va ?'), undefined);
  await ask('Demande-lui autre chose');
  voice.cancel();
  assert.equal(await ask('Confirme'), undefined);
  assert.equal(sent.length, 1);
});

test('reads final Codex responses and ignores commentary, and detects an empty composer', t => {
  assert.equal(codexComposerReady('  ›\n', 0), true);
  assert.equal(codexComposerReady('  › unfinished draft\n', 0), false);
  assert.equal(codexComposerReady('  › \x1b[38;2;200;100;50mcolored draft', 0), false);
  assert.equal(codexComposerReady('  › \x1b[2mplaceholder', 0), true);
  assert.equal(codexComposerReady('  ›\nAn unrelated dialog', 1), false);
  const dir = mkdtempSync(path.join(tmpdir(), 'echo-voice-rollout-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'rollout.jsonl');
  const reply = { type: 'event_msg', payload: { type: 'task_complete', last_agent_message: 'Exact answer' } };
  const comment = { type: 'response_item', payload: { phase: 'commentary', role: 'assistant', content: [{ text: 'Thinking' }] } };
  writeFileSync(file, [reply, comment].map(item => JSON.stringify(item)).join('\n') + '\n{"incomplete"');
  assert.equal(lastCodexReply(file), 'Exact answer');
});
