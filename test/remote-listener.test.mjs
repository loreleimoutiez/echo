import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { themes } from '../src/theme.mjs';
import { directoryExplorer } from '../src/remote-directories.mjs';
import { Store } from '../src/store.mjs';
import { createRemoteListener, launchRemoteCodex, remoteCodexReader } from '../src/remote-listener.mjs';

test('remote listener authorizes read-only Codex state and saved replies', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'echo-remote-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const rollout = path.join(directory, 'rollout.jsonl');
  writeFileSync(rollout, JSON.stringify({
    type: 'event_msg', payload: { type: 'task_complete', last_agent_message: 'Saved answer.' },
  }) + '\n');

  const calls = [];
  const reader = remoteCodexReader(args => {
    calls.push(args);
    switch (args[0]) {
      case 'list-panes': return '%4\t123\tnode\t2\tAtlas\n%8\t456\tbash\t3\tShell\n';
      case 'capture-pane':
        assert.equal(args.at(-1), '%4');
        return '• Working (12s • esc to interrupt)\n\n› ';
      case 'display-message':
        assert.equal(args[3], '%4');
        return '0 2';
      default: assert.fail('Unexpected tmux action: ' + args[0]);
    }
  }, pid => pid === '123' ? { detected: true, rollout } : { detected: false });
  let theme = themes.porcelain;
  const server = createRemoteListener({ token: 'test-secret', reader, theme: () => theme, quotas: () => ({ codex: 'Codex 32% left', openrouter: null, elevenlabs: null }) }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const auth = { headers: { Authorization: 'Bearer test-secret' } };
  const page = await fetch(base);
  assert.match(await page.text(), /Echo Remote/);
  assert.equal(page.headers.get('cache-control'), 'no-store');
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const manifest = await (await fetch(base + '/manifest.webmanifest')).json();
  assert.equal(manifest.short_name, 'Echo');
  assert.equal(manifest.start_url, '/');
  for (const icon of manifest.icons) {
    const response = await fetch(base + icon.src);
    assert.equal(response.headers.get('content-type'), 'image/png');
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(bytes.readUInt32BE(16) + 'x' + bytes.readUInt32BE(20), icon.sizes);
  }
  assert.deepEqual(await (await fetch(base + '/theme-version')).json(), { name: 'porcelain' });
  assert.match(await (await fetch(base + '/theme.css')).text(), /color-scheme:light/);
  theme = themes.graphite;
  assert.deepEqual(await (await fetch(base + '/theme-version')).json(), { name: 'graphite' });
  assert.match(await (await fetch(base + '/theme.css?v=1')).text(), /color-scheme:dark/);
  assert.equal((await fetch(base + '/client.js')).status, 200);
  assert.equal((await fetch(base + '/api/quotas')).status, 401);
  assert.deepEqual(await (await fetch(base + '/api/quotas', auth)).json(), {
    codex: 'Codex 32% left', openrouter: null, elevenlabs: null,
  });
  assert.equal((await fetch(base + '/api/codex')).status, 401);
  assert.equal((await fetch(base + '/api/codex/4/reply', { headers: { Authorization: 'Bearer bad-secret!' } })).status, 401);
  assert.equal((await fetch(base + '/api/codex', { ...auth, method: 'POST' })).status, 405);
  assert.deepEqual(calls, []);

  const sessions = await (await fetch(base + '/api/codex', auth)).json();
  assert.deepEqual(sessions, [{ pane: '%4', index: '2', name: 'Atlas', state: 'working' }]);
  assert.deepEqual(await (await fetch(base + '/api/workspace', auth)).json(), [
    { ...sessions[0], kind: 'codex', directory: '' },
    { pane: '%8', index: '3', name: 'Shell', kind: 'shell', directory: '' },
  ]);
  assert.equal((await fetch(base + '/api/codex/8/reply', auth)).status, 404);
  assert.deepEqual(await (await fetch(base + '/api/codex/4/reply', auth)).json(), {
    name: 'Atlas', reply: 'Saved answer.', truncated: false,
  });
  assert.equal((await fetch(base + '/api/codex/4/reply?token=test-secret')).status, 404);
});

test('Remote resolves resumed Codex replies by exact session ID and previews only idle panes', t => {
  const home = mkdtempSync(path.join(tmpdir(), 'echo-codex-home-'));
  const previous = process.env.CODEX_HOME;
  process.env.CODEX_HOME = home;
  t.after(() => {
    if (previous === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previous;
    rmSync(home, { recursive: true, force: true });
  });
  const dir = path.join(home, 'sessions', '2026', '12', '06');
  mkdirSync(dir, { recursive: true });
  const id = '12345678-1234-1234-1234-123456789abc';
  writeFileSync(path.join(dir, 'rollout-2026-12-06-' + id + '.jsonl'), JSON.stringify({
    type: 'event_msg', payload: { type: 'task_complete', last_agent_message: 'Saved from the exact session.' },
  }));
  let screen = 'Older output\nResult\n› ';
  const reader = remoteCodexReader(args => {
    if (args[0] === 'list-panes') return '%4\t123\tcodex\t2\tAtlas\t/work\tcodex resume ' + id;
    if (args[0] === 'display-message') return '0 2';
    if (args[0] === 'capture-pane') return screen;
    assert.fail('Unexpected tmux action: ' + args[0]);
  }, () => ({}));
  assert.deepEqual(reader.reply('%4'), { name: 'Atlas', reply: 'Saved from the exact session.', truncated: false });
  assert.match(reader.preview('%4').text, /Result/);
  screen = '• Working (12s • esc to interrupt)\n\n› ';
  assert.equal(reader.preview('%4'), null);
});

test('remote chat requires authorization and handles one bounded conversation turn at a time', async t => {
  const voices = [];
  const targets = [];
  let finish;
  let entered;
  const entry = new Promise(resolve => { entered = resolve; });
  const held = new Promise(resolve => { finish = resolve; });
  const server = createRemoteListener({
    token: 'test-secret',
    history: target => [{ role: 'assistant', text: target ?? 'Previous reply.' }],
    conversation: async (message, signal, playVoice, note, navigation, target) => {
      voices.push(playVoice);
      targets.push(target);
      assert.equal(message, 'Tell me a story.');
      assert.equal(signal.aborted, false);
      entered();
      await held;
      return { reply: 'Here is a story.', playback: playVoice, ...(playVoice ? { audio: 'dGVzdA==' } : {}) };
    },
  }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const endpoint = `http://127.0.0.1:${server.address().port}/api/chat`;
  const post = (body, authorization = 'Bearer test-secret', route = '', extraHeaders = {}) => fetch(endpoint + route, {
    method: 'POST',
    headers: { Authorization: authorization, 'Content-Type': 'application/json', ...extraHeaders },
    body: JSON.stringify(body),
  });
  assert.equal((await post({ message: 'Tell me a story.' }, '')).status, 401);
  assert.equal((await post({ message: '' })).status, 400);
  assert.equal((await post({ message: 'x'.repeat(26000) })).status, 413);
  assert.equal(voices.length, 0);
  assert.equal((await fetch(endpoint + '/history')).status, 401);
  assert.deepEqual(await (await fetch(endpoint + '/history', {
    headers: { Authorization: 'Bearer test-secret' },
  })).json(), [{ role: 'assistant', text: 'Previous reply.' }]);
  const answer = post({ message: '  Tell me a story. ' });
  await entry;
  try {
    assert.equal((await post({ message: 'Do not overlap.' })).status, 409);
  } finally {
    finish();
  }
  assert.deepEqual(await (await answer).json(), { reply: 'Here is a story.', playback: true, audio: 'dGVzdA==' });
  const projectHeaders = { 'X-Echo-Chat-Tab': 'echo:@2' };
  const history = await fetch(endpoint + '/history', {
    headers: { Authorization: 'Bearer test-secret', ...projectHeaders },
  });
  assert.deepEqual(await history.json(), [{ role: 'assistant', text: 'echo:@2' }]);
  const silent = await post({ message: 'Tell me a story.' }, 'Bearer test-secret', '/text', projectHeaders);
  assert.deepEqual(await silent.json(), { reply: 'Here is a story.', playback: false });
  assert.deepEqual(voices, [true, false]);
  assert.deepEqual(targets, [undefined, 'echo:@2']);
});

test('browser routes free speech to Echo and resumes listening after the ElevenLabs clip', async () => {
  const elements = new Map();
  const recognizers = [];
  const clips = [];
  const calls = [];
  let started;
  const playing = new Promise(resolve => { started = resolve; });
  function makeElement() {
    return {
      addEventListener(name, fn) { this[name] = fn; },
      setAttribute() {},
      append() {},
      replaceChildren() {},
    };
  }
  function element(id) {
    if (!elements.has(id)) elements.set(id, makeElement());
    return elements.get(id);
  }
  element('code').value = 'test-secret';
  element('language').value = 'fr-FR';
  runInNewContext(readFileSync(new URL('../assets/remote/client.js', import.meta.url), 'utf8'), {
    document: { getElementById: element, createElement: makeElement },
    window: {
      SpeechRecognition: class {
        start() { recognizers.push(this); }
      },
      speechSynthesis: { cancel() {} },
      addEventListener() {},
    },
    fetch: async (url, options) => {
      calls.push({ url, body: JSON.parse(options.body), authorization: options.headers.Authorization });
      return { ok: true, json: async () => ({ reply: 'Je t’écoute.', playback: true, audio: 'dGVzdA==' }) };
    },
    Audio: class {
      async play() { clips.push(this); started(); }
      pause() {}
      removeAttribute() {}
    },
    URL: { createObjectURL: () => 'blob:voice', revokeObjectURL() {} },
    AbortController, atob, Blob,
  });
  element('voice').click();
  assert.equal(recognizers.length, 1);
  recognizers[0].onresult({ results: [[{ transcript: 'Parlons de ma journée.' }]] });
  recognizers[0].onend();
  await playing;
  assert.deepEqual(calls, [{
    url: '/api/chat', body: { message: 'Parlons de ma journée.' }, authorization: 'Bearer test-secret',
  }]);
  assert.equal(element('reply').textContent, 'Je t’écoute.');
  assert.equal(recognizers.length, 1);
  clips[0].onended();
  assert.equal(recognizers.length, 2);
});

test('remembered HTTPS access survives a new launch code and can be forgotten', async t => {
  const pairingKey = Buffer.alloc(32, 19);
  async function start(token) {
    const server = createRemoteListener({
      token, pairingKey, reader: { list: () => [] },
    }).listen(0, '127.0.0.1');
    t.after(() => new Promise(resolve => server.close(resolve)));
    await once(server, 'listening');
    return `http://127.0.0.1:${server.address().port}`;
  }
  const first = await start('first-code');
  const second = await start('new-code');
  const denied = await fetch(first + '/api/access', { method: 'POST' });
  assert.equal(denied.status, 401);
  assert.equal(denied.headers.get('set-cookie'), null);
  const paired = await fetch(first + '/api/access', {
    method: 'POST', headers: { Authorization: 'Bearer first-code' },
  });
  assert.equal(paired.status, 200);
  const value = paired.headers.get('set-cookie');
  assert.match(value, /^__Host-echo_remote=/);
  assert.match(value, /Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=2592000/);
  assert.doesNotMatch(value, /first-code/);
  const cookie = value.split(';')[0];
  const headers = { Cookie: cookie };
  assert.deepEqual(await (await fetch(second + '/api/access', { headers })).json(), { remembered: true });
  assert.equal((await fetch(second + '/api/codex', { headers })).status, 200);
  assert.equal((await fetch(second + '/api/codex', { headers: { Cookie: cookie + 'a' } })).status, 401);
  assert.equal((await fetch(second + '/api/codex', { headers: { Authorization: 'Bearer first-code' } })).status, 401);
  const forgotten = await fetch(second + '/api/access', { method: 'DELETE', headers });
  assert.match(forgotten.headers.get('set-cookie'), /^__Host-echo_remote=;.*Max-Age=0$/);
  assert.deepEqual(await forgotten.json(), { remembered: false });
});

test('managed pairing requires a cookie and revocation also invalidates the pairing code', async t => {
  let key = Buffer.alloc(32, 7);
  const now = Date.now();
  const server = createRemoteListener({
    token: 'pairing-code', pairingKey: () => key, pairingExpires: now + 60_000,
    reader: { list: () => [] },
  }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const root = `http://127.0.0.1:${server.address().port}`;
  const headers = { Authorization: 'Bearer pairing-code', 'X-Echo-Session-Only': '1' };
  assert.equal((await fetch(root + '/api/codex', { headers })).status, 401);
  const pair = () => fetch(root + '/api/access', { method: 'POST', headers });
  const result = await pair();
  const cookie = result.headers.get('set-cookie');
  assert.equal(result.status, 200);
  assert.match(cookie, /Secure; HttpOnly; SameSite=Strict$/);
  const withCookie = () => fetch(root + '/api/codex', { headers: { Cookie: cookie.split(';')[0] } });
  assert.equal((await withCookie()).status, 200);
  key = Buffer.alloc(32, 8);
  assert.equal((await withCookie()).status, 401);
  assert.equal((await pair()).status, 401);
});

test('remote Codex commands wait for a ready original session and require fresh approval', async t => {
  const writes = [];
  let pid = '123';
  let screen = '• Working (12s • esc to interrupt)\n\n› ';
  const reader = remoteCodexReader(args => {
    switch (args[0]) {
      case 'list-panes': return `%4\t${pid}\tcodex\t2\tAtlas\t/work/atlas\n`;
      case 'capture-pane': return screen;
      case 'display-message':
        return args.at(-1) === '#{pane_in_mode}' ? '0' : '0 ' + (screen.split('\n').length - 1);
      case 'set-buffer':
      case 'send-keys':
        writes.push(args);
        return '';
      default: assert.fail('Unexpected tmux action: ' + args[0]);
    }
  }, () => ({ detected: true }));
  const server = createRemoteListener({ token: 'test-secret', reader }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const endpoint = `http://127.0.0.1:${server.address().port}/api/codex/4/`;
  const post = (route, body) => fetch(endpoint + route, {
    method: 'POST',
    headers: { Authorization: 'Bearer test-secret', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const reply = async (route, body) => (await post(route, body)).json();

  const draft = await reply('draft', { message: 'Check the guide.' });
  assert.equal(draft.name, 'Atlas');
  assert.equal(draft.directory, '/work/atlas');
  assert.equal(draft.state, 'working');
  assert.deepEqual(await reply('send', { id: draft.id }), { state: 'working' });
  assert.deepEqual(writes, []);
  screen = '› existing draft';
  assert.deepEqual(await reply('send', { id: draft.id }), { state: 'draft' });
  assert.deepEqual(writes, []);
  screen = '› ';
  assert.deepEqual(await reply('send', { id: draft.id }), { sent: true, name: 'Atlas' });
  assert.equal(writes.length, 1);
  assert.ok(writes[0].includes('Check the guide.'));
  assert.equal((await post('send', { id: draft.id })).status, 404);

  const beforeReplacement = await reply('draft', { message: 'Still for Atlas.' });
  pid = '456';
  assert.deepEqual(await reply('send', { id: beforeReplacement.id }), { changed: true });
  assert.equal(writes.length, 1);

  const approval = command => [
    'Would you like to run the following command?',
    command,
    '› 1. Yes, proceed (y)',
    '  2. No, and tell Codex what to do differently (esc)',
    'Press enter to confirm or esc to cancel',
  ].join('\n');
  screen = approval('npm test');
  const request = await reply('decision', { choice: 'approve-once' });
  assert.match(request.prompt, /npm test/);
  assert.equal(writes.length, 1);
  screen = approval('npm run lint');
  assert.deepEqual(await reply('send', { id: request.id }), { changed: true });
  assert.equal(writes.length, 1);
  const updated = await reply('decision', { choice: 'decline' });
  assert.deepEqual(await reply('send', { id: updated.id }), { sent: true, name: 'Atlas' });
  assert.deepEqual(writes[1], ['send-keys', '-t', '%4', 'Escape']);
  assert.equal((await post('send', { id: updated.id })).status, 404);
  screen = approval('npm test').replace('Yes, proceed (y)', 'Yes, grant these permissions');
  assert.deepEqual(await reply('decision', { choice: 'approve-once' }), { unsupported: true });
  const getPrompt = async () => (await (await fetch(endpoint + 'prompt', {
    headers: { Authorization: 'Bearer test-secret' },
  })).json()).prompt;
  screen = 'Allow the example MCP server to run tool "remember"?\n› 1. Allow\n  2. Allow for this session\n  4. Cancel\nenter to submit | esc to cancel';
  const menu = await getPrompt();
  assert.deepEqual(menu.options.map(item => item.number), [1, 2, 4]);
  const cancel = await reply('decision', { choice: '4:' + menu.signature });
  assert.equal(cancel.label, 'Cancel');
  screen = screen.replace('"remember"', '"read"');
  assert.deepEqual(await reply('send', { id: cancel.id }), { changed: true });
  assert.deepEqual(await reply('decision', { choice: '4:' + menu.signature }), { changed: true });
  assert.equal(writes.length, 2);
  const updatedMenu = await getPrompt();
  const allow = await reply('decision', { choice: '2:' + updatedMenu.signature });
  assert.equal(allow.label, 'Allow for this session');
  assert.deepEqual(await reply('send', { id: allow.id }), { sent: true, name: 'Atlas' });
  assert.deepEqual(writes.at(-1), ['send-keys', '-t', '%4', 'Down', 'Enter']);
  screen = 'Question 1/2\nWhich approach?\n› 1. First\n  2. Second\n←/→ to navigate questions · Enter to submit answer';
  assert.equal((await getPrompt()).options[1].label, 'Second');
  screen = screen.replace('submit answer', 'submit all');
  assert.equal((await getPrompt()).options, undefined);
});

test('opening and resuming Codex remotely use saved targets and keep desktop focus', t => {
  const base = mkdtempSync(path.join(tmpdir(), 'echo-remote-favorites-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const project = path.join(base, 'Atlas');
  mkdirSync(project);
  const data = path.join(base, 'data');
  const store = new Store(data);
  const id = '12345678-1234-1234-1234-123456789abc';
  try {
    store.set('workspaceFavorites', JSON.stringify([project]));
    store.set('workspaceSessions', JSON.stringify([{ mode: 'codex', name: 'Review', directory: project, id }]));
  } finally {
    store.close();
  }
  const commands = [];
  const tmux = command => { commands.push(command); return '%8\n'; };
  let existing;
  const reader = { existingSession: session => session === id ? existing : undefined };
  assert.equal(launchRemoteCodex(tmux, reader, base, data, 'open', '/tmp'), undefined);
  assert.deepEqual(launchRemoteCodex(tmux, reader, base, data, 'open', 'atlas'), { pane: '%8', name: 'Atlas' });
  assert.equal(commands[0][0], 'new-window');
  assert.ok(commands[0].includes('-d'));
  assert.ok(commands[0].includes(project));
  assert.deepEqual(launchRemoteCodex(tmux, reader, base, data, 'resume', 'review'), { pane: '%8', name: 'Review' });
  assert.deepEqual(commands[1].slice(-2), ['resume', id]);
  existing = { pane: '%8', name: 'Review', existing: true };
  assert.deepEqual(launchRemoteCodex(tmux, reader, base, data, 'resume', 'review'), existing);
  assert.equal(commands.length, 2);
});

test('workspace inventory joins Echo project chats with live native tabs without mirror duplicates', () => {
  const reader = remoteCodexReader((args, socket) => {
    if (socket === 'test-dock') return '@1\t1\t%1\techo-tui _chat --welcome\t/work\n@2\t0\t%2\techo-tui _chat --project\t/work/Atlas\n';
    if (args[0] === 'list-panes') return [
      '%1\t101\ttmux\t0\tEcho\t/work\ttmux -L test-dock attach-session',
      '%5\t102\tbash\t1\tShell\t/work\tbash',
      '%9\t105\tawf\t1\tShell\t/work\tbash',
      '%6\t103\tcodex\t2\tBuilder\t/work\tcodex',
      '%7\t104\ttmux\t2\tBuilder\t/work\ttmux -L test-dock attach-session',
    ].join('\n');
    if (args[0] === 'capture-pane') return '• Working (12s • esc to interrupt)\n\n› ';
    if (args[0] === 'display-message') return '0 2';
    assert.fail('Unexpected tmux action: ' + args[0]);
  }, pid => {
    assert.notEqual(pid, '105', 'Do not look for interactive Codex under AWF');
    return {};
  }, 'test-dock');
  assert.deepEqual(reader.inventory(), [
    { pane: 'echo:@1', name: 'General', kind: 'echo' },
    { pane: 'echo:@2', name: 'Atlas', kind: 'echo', directory: '/work/Atlas' },
    { pane: '%9', index: '1', name: 'Shell', kind: 'shell', directory: '/work', state: 'working' },
    { pane: '%6', index: '2', name: 'Builder', kind: 'codex', state: 'working', directory: '/work' },
  ]);
});

test('voice note upload and playback require Echo Remote access', async t => {
  const id = '12345678-1234-1234-1234-123456789abc';
  const server = createRemoteListener({
    token: 'test-secret',
    conversation: async (message, signal, playVoice, note) => {
      assert.equal(message, undefined);
      assert.equal(signal.aborted, false);
      assert.equal(playVoice, true);
      assert.equal(note.type, 'audio/webm');
      assert.equal(note.bytes.toString(), 'mock-note');
      return { reply: 'Echo reply.', transcript: 'My voice note.', userAudioId: id };
    },
    readAudio: audio => audio === id ? { type: 'audio/webm', bytes: Buffer.from('mock-note') } : undefined,
  }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const endpoint = `http://127.0.0.1:${server.address().port}/api/chat/`;
  const headers = { Authorization: 'Bearer test-secret' };
  const upload = (authorization, type) => fetch(endpoint + 'voice-note', {
    method: 'POST', headers: { Authorization: authorization, 'Content-Type': type }, body: 'mock-note',
  });
  assert.equal((await upload('', 'audio/webm')).status, 401);
  assert.equal((await upload(headers.Authorization, 'text/html')).status, 415);
  const sent = await upload(headers.Authorization, 'audio/webm;codecs=opus');
  assert.deepEqual(await sent.json(), { reply: 'Echo reply.', transcript: 'My voice note.', userAudioId: id });
  assert.equal((await fetch(endpoint + 'audio/' + id)).status, 401);
  const clip = await fetch(endpoint + 'audio/' + id, { headers });
  assert.equal(clip.headers.get('content-type'), 'audio/webm');
  assert.equal(await clip.text(), 'mock-note');
});

test('remote explorer reads the live tree, exposes root and launches only an explicitly chosen tab', async t => {
  const base = mkdtempSync(path.join(tmpdir(), 'echo-explorer-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const workspace = path.join(base, 'Projet à tester');
  mkdirSync(workspace);
  const commands = [];
  const explorer = directoryExplorer(args => { commands.push(args); return '%9'; }, base, () => [workspace]);
  const server = createRemoteListener({
    token: 'test-secret', explorer, reader: { inventory: () => [] },
    conversation(message, signal, voice, note, navigation) {
      assert.equal(message, 'On pourrait ouvrir un terminal dans ce dossier ?');
      assert.equal(navigation.directory, workspace);
      return { reply: 'Opening proposal', remoteAction: { kind: 'open_shell' } };
    },
  }).listen(0, '127.0.0.1');
  t.after(() => new Promise(resolve => server.close(resolve)));
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;
  const headers = { Authorization: 'Bearer test-secret' };
  const directories = url + '/api/directories';
  const inspect = async target => (await fetch(directories + '?' + new URLSearchParams({ path: target }), { headers })).json();
  assert.equal((await fetch(directories)).status, 401);
  assert.equal((await inspect('/')).parent, null);
  assert.equal((await inspect(base)).entries[0].name, 'Projet à tester');
  writeFileSync(path.join(workspace, '.new-file'), 'data');
  assert.deepEqual((await inspect(workspace)).entries, [{ name: '.new-file', kind: 'file' }]);
  assert.equal((await fetch(directories + '?' + new URLSearchParams({ path: path.join(workspace, '.new-file') }), { headers })).status, 404);
  const question = await fetch(url + '/api/chat?' + new URLSearchParams({ directory: workspace }), {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'On pourrait ouvrir un terminal dans ce dossier ?' }),
  });
  assert.equal((await question.json()).remoteAction.kind, 'open_shell');
  assert.deepEqual(commands, []);
  const opened = await fetch(directories + '/shell', {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: workspace }),
  });
  assert.deepEqual(await opened.json(), { pane: '%9', directory: workspace, kind: 'shell' });
  assert.equal(commands[0][0], 'new-window');
  assert.ok(commands[0].includes(workspace));
});

test('the TUI attention marker keeps a waiting Codex tab distinct from an unknown state', () => {
  const reader = remoteCodexReader(args => {
    if (args[0] === 'list-panes') return '%4\t123\tcodex\t2\tAtlas\t/work\tcodex\t1';
    if (args[0] === 'capture-pane') return 'A resized Codex pane';
    if (args[0] === 'display-message') return '0 0';
    assert.fail('Unexpected tmux action: ' + args[0]);
  }, () => ({}));
  assert.equal(reader.inventory()[0].state, 'attention');
});
