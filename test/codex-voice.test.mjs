import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { codexActivity, codexComposerReady, codexNeedsInput, createCodexVoice, lastCodexReply, readCodexPrompt } from '../src/codex-voice.mjs';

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

test('Codex attention distinguishes input controls from conversation text', () => {
  assert.equal(codexNeedsInput('Which option?\n› 1. First\n  2. None of the above\nenter to submit all'), 'question');
  assert.equal(codexNeedsInput('Should I proceed?\n\n› Tell Codex what to do\n? for shortcuts'), undefined);
  assert.equal(codexNeedsInput('Would you like to run the following command?\n  1. Yes, proceed\n  2. No'), undefined);
});

test('voice identifies waiting sessions, reads their prompts and switches on request', async () => {
  const tabs = [
    { id: '@1', name: 'Écho', kind: 'approval' },
    { id: '@2', name: 'Tower', kind: 'question' },
  ];
  const focused = [];
  const voice = createCodexVoice({
    tabs: () => tabs,
    attention: () => tabs,
    focus: tab => focused.push(tab.id),
    readPrompt: tab => 'Prompt for ' + tab.name,
  });
  const ask = text => voice.handle(text, new AbortController().signal);
  assert.match(await ask('Quelles sessions attendent une action ?'), /Écho attend une autorisation.*Tower attend une réponse/);
  assert.match(await ask('Echo, qui a besoin de moi ?'), /Tower attend une réponse/);
  assert.equal(await ask('Lis-moi la question de Tower'), 'Prompt for Tower');
  assert.match(await ask('Ouvre Tower'), /Tower ouvert/);
  assert.deepEqual(focused, ['@2']);
  assert.equal(await ask('Oui'), undefined);
});

test('approval detection handles wrapped requests and newer choice text', () => {
  assert.equal(codexNeedsInput('Would you like to run the following\ncommand?\n› 1. Yes, proceed\n2. No\nPress Enter to confirm or Esc to cancel'), 'approval');
  assert.equal(codexNeedsInput('Would you like to send input to terminal 4?\n› Yes, just this once\nNo\n↵ to confirm'), 'approval');
});

test('approval remains visible when a long Codex request pushes its title out of view', () => {
  const menu = '› 1. Yes, proceed (y)\n  2. No, and tell Codex what to do differently (esc)\n\n  Press enter to confirm or esc to cancel';
  assert.equal(codexNeedsInput('…\n' + menu), 'approval');
  assert.equal(codexNeedsInput(menu + '\n\n› Ask Codex anything\n? for shortcuts'), undefined);
});

test('working Codex keeps the dictated message without sending it', async () => {
  const working = '• Working (12s • esc to interrupt)\n\n› ';
  assert.equal(codexActivity(working, 2), 'working');
  assert.equal(codexActivity('• Working (13m 45s • esc to interrupt) · 1 background terminal running\n› ', 1), 'working');
  assert.equal(codexActivity('• Preparing (7m 42s • esc to\n  interrupt) · /ps to view\n› ', 2), 'working');
  assert.equal(codexActivity('The keyboard help mentions Esc to interrupt\n› ', 1), 'ready');
  assert.equal(codexActivity('› keep this draft', 0), 'draft');
  assert.equal(codexActivity('› ', 0, true), 'unavailable');
  const tab = { id: '@2', pane: '%4', name: 'Docs', directory: '/work/docs' };
  let activity = 'working';
  const sent = [];
  const voice = createCodexVoice({
    tabs: () => [tab], activity: () => activity,
    send: (_, message) => { sent.push(message); return true; },
  });
  const ask = text => voice.handle(text, new AbortController().signal);
  assert.match(await ask('Codex status'), /Docs : still working/);
  await ask('Ask Codex to check the guide');
  assert.match(await ask('Confirm'), /kept your message/);
  assert.deepEqual(sent, []);
  activity = 'ready';
  assert.match(await ask('Confirm'), /sent to Docs/);
  assert.deepEqual(sent, ['to check the guide']);
});

test('Codex attention recognizes network, terminal and numbered question prompts', () => {
  const cases = [
    ['Do you want to approve network access to "example.test"?',
      '› 1. Yes, just this once (y)\n  2. No\nPress Enter to confirm or Esc to cancel', 'approval'],
    ['Would you like to send input to terminal 42?',
      '› 1. Yes, proceed (y)\n  2. No\nPress Enter to confirm or Esc to cancel', 'approval'],
    ['Allow the example MCP server to run tool "remember"?',
      '› 1. Allow — Run the tool and continue\n  2. Allow for this session\n  4. Cancel\nenter to submit | esc to cancel', 'approval'],
    ['Question 1/2', 'Which approach?\n› 1. First option\n←/→ to navigate questions · Enter to submit answer', 'question'],
    ['Implement this plan?', '› 1. Yes, implement this plan\n  2. No, stay in Plan mode\nPress Enter to select', 'question'],
  ];
  for (const [heading, controls, kind] of cases) {
    assert.equal(codexNeedsInput(heading + '\n' + controls), kind);
    assert.equal(codexNeedsInput(heading + '\n\n› \n? for shortcuts'), undefined);
  }
});

test('Remote can act on verified Codex menus with an arrow-key footer or long command', () => {
  for (const footer of ['↵ to confirm | esc to cancel', 'Enter (↵) to confirm | esc to cancel']) {
    const screen = 'Would you like to run the following command?\n' +
      'npm test -- ' + 'path/to/test '.repeat(180) +
      '\n› 1. Yes, proceed (y)\n  2. No, and tell Codex what to do differently (esc)\n' + footer;
    const tmux = args => args[0] === 'capture-pane' ? screen : '0';
    const prompt = readCodexPrompt(tmux, '%4');
    assert.equal(prompt.text, screen);
    assert.deepEqual(prompt.options.map(({ number, selected }) => [number, selected]), [[1, true], [2, false]]);
    assert.equal(readCodexPrompt(args => args[0] === 'capture-pane' ? screen : '1', '%4').options, undefined);
  }
});
