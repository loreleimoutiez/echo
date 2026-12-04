import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { once, EventEmitter } from 'node:events';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { Store } from '../src/store.mjs';
import { customizationCommands } from '../src/chat-customization.mjs';
import { contextFor } from '../src/assistant-context.mjs';
import { Audio } from '../src/audio.mjs';
import { createPresence, readCodexQuota } from '../src/presence.mjs';

function fixture(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'echo-personality-presence-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return (name, text, mode) => {
    const file = path.join(cwd, name);
    writeFileSync(file, text, { mode });
    return file;
  };
}

test('JSON persona previews and activates atomically without changing saved context', t => {
  const file = fixture(t);
  const cwd = path.dirname(file('profile.json', ''));
  const store = new Store(path.join(cwd, 'data'));
  t.after(() => store.close());
  const output = [];
  const command = customizationCommands(store, cwd, 'chat', text => output.push(text));
  const profile = { version: 1, name: 'Design partner', instructions: 'Explain tradeoffs.\nBe direct.', voiceId: 'voice_42' };
  store.set('workspacePersona', 'Previous style');
  store.set('workspaceProfile', 'My collaboration preferences');
  const oldVoice = store.get('voiceId');
  const session = store.session('chat', 'Echo', cwd);
  const memory = store.addMemory('Approved project decision', { cwd });
  store.message('chat', 'user', 'Earlier message');
  store.saveCard({ id: 'vision-chat', title: 'Product vision', text: 'The product brief', cwd });
  store.activateLorebook({
    title: 'Handbook', scope: 'project', entries: [{ title: 'Reference', text: 'Keep it', keywords: [] }],
  }, cwd);
  const savedContext = () => {
    const { clock, ...context } = contextFor(store, session, 'Approved project decision');
    return context;
  };
  const before = savedContext();
  assert.equal(before.memories.length, 1);
  file('profile.json', JSON.stringify(profile));
  command('persona-import', 'profile.json');
  assert.match(output.at(-1), /Design partner[\s\S]*Explain tradeoffs\.[\s\S]*voice_42/);
  assert.equal(store.get('workspacePersona'), 'Previous style');
  assert.equal(store.get('voiceId'), oldVoice);
  assert.equal(store.get('workspacePersonaName'), '');

  const set = store.set.bind(store);
  store.set = (key, value) => {
    if (key === 'voiceId') throw Error('Simulated write failure');
    set(key, value);
  };
  assert.throws(() => command('persona-activate', ''), /write failure/);
  assert.equal(store.get('workspacePersonaName'), '');
  assert.equal(store.get('voiceId'), oldVoice);
  assert.deepEqual(savedContext(), before);

  store.set = set;
  file('profile.json', '{}');
  command('persona-activate', '');
  assert.equal(store.get('voiceId'), profile.voiceId);
  command('identity', '');
  assert.match(output.at(-1), /Echo · Active profile: Design partner/);
  assert.equal(store.getSession('chat').title, 'Echo');
  assert.equal(store.memory(memory).state, 'active');
  assert.deepEqual(savedContext(), { ...before, persona: profile.instructions });

  const { voiceId, ...withoutVoice } = profile;
  file('profile.json', JSON.stringify(withoutVoice));
  command('persona-import', 'profile.json');
  for (const invalid of [{ version: 2 }, { voiceId: 42 }, { name: 'Two\nlines' }, { instructions: 'x'.repeat(4001) }]) {
    file('profile.json', JSON.stringify({ ...profile, ...invalid }));
    assert.throws(() => command('persona-import', 'profile.json'));
    assert.throws(() => command('persona-activate', ''), /Preview/);
  }
  file('profile.json', JSON.stringify(withoutVoice));
  command('persona-import', 'profile.json');
  command('persona-activate', '');
  assert.equal(store.get('voiceId'), voiceId);
  file('style.md', 'Markdown working style.');
  command('persona-import', 'style.md');
  command('persona-activate', '');
  assert.equal(store.get('workspacePersonaName'), '');
  assert.equal(store.get('voiceId'), voiceId);
});

test('quota reads the Codex stdio RPC in handshake order and validates windows', async t => {
  const file = fixture(t);
  const command = file('codex', `#!/usr/bin/env node
const { createInterface } = require('node:readline');
if (process.argv.slice(2).join(' ') !== 'app-server --stdio') process.exit(1);
const send = value => console.log(JSON.stringify(value));
let stage = 0;
createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line);
  if (stage++ === 0 && method === 'initialize') return send({ id, result: {} });
  if (stage === 2 && method === 'initialized' && id === undefined) return;
  if (stage !== 3 || method !== 'account/rateLimits/read') process.exit(2);
  const mode = process.env.ECHO_TEST_QUOTA;
  if (mode === 'hang') { process.on('SIGTERM', () => {}); return; }
  if (mode === 'exit') process.exit(3);
  if (mode === 'error') return send({ id, error: { code: -32603, message: 'Private account data' } });
  if (mode === 'malformed') { console.log('bad json'); send(null); return; }
  const primary = { usedPercent: 20, windowDurationMins: 300 };
  const secondary = { usedPercent: 95, windowDurationMins: 10080 };
  const rateLimits = { primary, secondary: { usedPercent: '90', windowDurationMins: 10080 } };
  if (mode === 'fallback') return send({ id, result: { rateLimits } });
  if (mode === 'invalid') return send({ id, result: { rateLimits: {
    primary: { usedPercent: -1, windowDurationMins: 300 },
    secondary: { usedPercent: 99, windowDurationMins: null },
  } } });
  send({ id, result: { rateLimits, rateLimitsByLimitId: { codex: { primary, secondary } } } });
});
`, 0o755);
  const read = (mode, options) => readCodexQuota({
    command, env: { ...process.env, ECHO_TEST_QUOTA: mode }, timeout: 350, ...options,
  });
  const primary = { window: 'primary', minutes: 300, remaining: 80 };
  const secondary = { window: 'secondary', minutes: 10080, remaining: 5 };
  assert.deepEqual(await read('success'), [secondary, primary]);
  assert.deepEqual(await read('fallback'), [primary]);
  for (const mode of ['error', 'invalid', 'exit', 'malformed', 'hang']) assert.deepEqual(await read(mode), [], mode);
  assert.deepEqual(await read('success', { command: command + '-missing' }), []);
  const controller = new AbortController();
  const task = read('hang', { signal: controller.signal, timeout: 5000 });
  controller.abort();
  assert.deepEqual(await task, []);
});

test('quota checks coalesce, show the closest window, and clear on close', async () => {
  const updates = [];
  let reads = 0;
  let finish;
  const presence = createPresence({
    status: (...args) => updates.push(args),
    read: ({ signal }) => new Promise(resolve => {
      reads++;
      finish = resolve;
      signal.addEventListener('abort', () => resolve([]), { once: true });
    }),
  });
  const first = presence.quota();
  const second = presence.quota();
  await Promise.resolve();
  assert.equal(reads, 1);
  finish([
    { window: 'secondary', minutes: 10080, remaining: 5 },
    { window: 'primary', minutes: 300, remaining: 80 },
  ]);
  assert.deepEqual(await Promise.all([first, second]), Array(2).fill('Codex secondary · 7d 5% left\nCodex primary · 5h 80% left'));
  assert.deepEqual(updates.at(-1), ['@echo_quota', 'Codex 7d 5% left']);
  assert.deepEqual(presence.snapshot(), ['Codex 7d 5% left']);
  const unavailable = presence.quota();
  await Promise.resolve();
  finish([]);
  assert.match(await unavailable, /unavailable/);
  assert.deepEqual(updates.at(-1), ['@echo_quota', 'Codex quota unavailable']);
  const pending = presence.quota();
  await Promise.resolve();
  await presence.close();
  assert.match(await pending, /unavailable/);
  assert.deepEqual(updates.at(-1), ['@echo_quota', '']);
});

test('playback starts at the ffplay audio clock and clears on exit, failure, or cancellation', async t => {
  const file = fixture(t);
  const ffplay = file('ffplay', `#!/usr/bin/env node
const boost = process.env.ECHO_TEST_BOOST;
if (process.argv[process.argv.indexOf('-volume') + 1] !== (boost ? '100' : '37')) process.exit(2);
const filter = process.argv.indexOf('-af');
const chain = process.argv[filter + 1];
if (boost ? filter < 0 || !chain.startsWith('volume=2,alimiter=') : filter >= 0) process.exit(2);
if (boost === '250' && !chain.includes('aeval=exprs=') || boost === '200' && chain.includes('aeval=exprs=')) process.exit(2);
process.stderr.write(' nan M-A: nan\\r');
setTimeout(() => {
  if (process.env.ECHO_TEST_PLAY === 'startup-failure') process.exit(1);
  process.stderr.write('  0.02 M-A: 0.000 fd=0\\r');
  setTimeout(() => process.exit(process.env.ECHO_TEST_PLAY === 'failure' ? 1 : 0), 200);
}, 35);
`, 0o755);
  const previousPath = process.env.PATH;
  process.env.PATH = path.dirname(ffplay) + path.delimiter + previousPath;
  t.after(() => {
    process.env.PATH = previousPath;
    delete process.env.ECHO_TEST_PLAY;
    delete process.env.ECHO_TEST_BOOST;
  });
  const playback = [];
  const events = new EventEmitter();
  let volume = '37';
  const audio = new Audio({ get: key => key === 'voiceVolume' ? volume : 'test' }, { onPlayback(active) {
    playback.push(active);
    events.emit('playback', active);
  } });
  t.after(() => audio.close());
  let synthesize;
  audio.client = () => ({ textToSpeech: { convert: () => new Promise(resolve => { synthesize = resolve; }) } });
  const speaking = audio.speak('Test playback');
  await delay(30);
  assert.deepEqual(playback, []);
  const frame = once(events, 'playback', { signal: AbortSignal.timeout(2000) });
  synthesize(new Uint8Array([1]));
  assert.equal((await frame)[0], true);
  await speaking;
  assert.deepEqual(playback, [true, false]);

  volume = '200';
  process.env.ECHO_TEST_BOOST = '200';
  await audio.welcome(ffplay);
  assert.deepEqual(playback.slice(-2), [true, false]);
  volume = '250';
  process.env.ECHO_TEST_BOOST = '250';
  await audio.welcome(ffplay);
  assert.deepEqual(playback.slice(-2), [true, false]);
  delete process.env.ECHO_TEST_BOOST;
  volume = '37';

  audio.client = () => ({ textToSpeech: { convert: async () => new Uint8Array([1]) } });
  process.env.ECHO_TEST_PLAY = 'startup-failure';
  const count = playback.length;
  await assert.rejects(audio.speak('Fail before playback'));
  assert.equal(playback.length, count);

  process.env.ECHO_TEST_PLAY = 'failure';
  const failedFrame = once(events, 'playback', { signal: AbortSignal.timeout(2000) });
  const failure = assert.rejects(audio.speak('Fail during playback'));
  await failedFrame;
  await failure;
  assert.equal(playback.at(-1), false);

  delete process.env.ECHO_TEST_PLAY;
  const nextFrame = once(events, 'playback', { signal: AbortSignal.timeout(2000) });
  const cancelled = audio.speak('Cancel playback');
  await nextFrame;
  audio.stopPlayback();
  assert.equal(playback.at(-1), false);
  const cancelledCount = playback.length;
  await cancelled;
  await delay(40);
  assert.equal(playback.length, cancelledCount);
});

test('ElevenLabs quota is conditional and displays the available percentage', async () => {
  const updates = [];
  let enabled = false;
  let reads = 0;
  let remaining = 37.6;
  const presence = createPresence({
    autoQuota: false,
    read: async () => [],
    voiceEnabled: () => enabled,
    readVoice: async () => { reads++; return remaining; },
    status: (...update) => updates.push(update),
  });
  try {
    assert.doesNotMatch(await presence.quota(), /ElevenLabs/);
    assert.equal(reads, 0);
    enabled = true;
    assert.deepEqual(await Promise.all([presence.refreshVoice(), presence.refreshVoice()]),
      ['ElevenLabs 37% left', 'ElevenLabs 37% left']);
    assert.equal(reads, 1);
    assert.deepEqual(updates.at(-1), ['@echo_elevenlabs', 'ElevenLabs 37% left']);
    remaining = null;
    assert.match(await presence.quota(), /ElevenLabs quota unavailable/);
  } finally {
    await presence.close();
  }
});
