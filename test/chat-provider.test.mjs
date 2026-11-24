import assert from 'node:assert/strict';
import { execFile, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/store.mjs';

const workspace = fileURLToPath(new URL('../src/workspace.mjs', import.meta.url));
const awf = spawnSync('which', ['awf'], { encoding: 'utf8' }).stdout?.trim();
const key = 'offline-chat-test-key';
const model = 'example/model: "quoted" # tag';

function fixture(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'echo-chat-provider-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const bin = path.join(cwd, 'bin');
  mkdirSync(bin);
  const data = path.join(cwd, 'data');
  const id = `workspace-${createHash('sha256').update(cwd).digest('hex')}`;
  const env = {
    PATH: `${bin}:${process.env.PATH}`, HOME: cwd, ECHO_DATA_DIR: data,
    ECHO_CHAT_PROVIDER: 'openai-compatible', ECHO_CHAT_MODEL: model,
    ECHO_CHAT_API_KEY: key, ELEVENLABS_API_KEY: '', ECHO_OPENROUTER_MANAGEMENT_KEY: '', OPENAI_API_KEY: 'unrelated-openai-key',
  };
  const fake = (name, source) => writeFileSync(path.join(bin, name),
    `#!${process.execPath}\n${source}`, { mode: 0o700 });
  function run(input, overrides) {
    return new Promise((resolve, reject) => {
      const child = execFile(process.execPath, ['--disable-warning=ExperimentalWarning', workspace, '_chat'],
        { cwd, env: { ...env, ...overrides }, timeout: 15000 }, (error, stdout, stderr) => {
          if (error) reject(new Error(`Chat exited with ${error.code ?? error.signal}`));
          else resolve(stdout + stderr);
        });
      child.stdin.end(input);
    });
  }
  return { cwd, data, id, run, fake };
}

test('compatible settings apply only to ordinary chat and reject unsafe configurations before AWF', async t => {
  const f = fixture(t);
  f.fake('codex', 'process.exit(1)');
  f.fake('awf', `
    const assert = require('node:assert/strict');
    const fs = require('node:fs');
    const args = process.argv;
    const input = JSON.parse(args[args.indexOf('--input') + 1].slice('context='.length));
    assert.equal(process.env.ECHO_CHAT_API_KEY, undefined);
    assert.equal(process.env.OPENAI_API_KEY, 'unrelated-openai-key');
    assert.match(fs.readFileSync(args[args.indexOf('run') + 1], 'utf8'), /provider: codex/);
    fs.appendFileSync('calls', (input.mode ?? 'conversation') + '\\n');
    const storage = args[args.indexOf('--storage') + 1];
    fs.mkdirSync(storage + '/states');
    fs.writeFileSync(storage + '/states/a.json', JSON.stringify({
      Status: 'completed', States: { reply: { JSON: { reply: 'Offline Codex reply' } } }
    }));
    console.log('Workflow ID: a');
  `);
  const output = await f.run('hello\n/handoff focus\n/quota\n/quit\n', {
    ECHO_CHAT_BASE_URL: `http://example.invalid/${key}`,
  });
  assert.match(output, /must use HTTPS or loopback HTTP/);
  assert.match(output, /Offline Codex reply/);
  assert.match(output, /Codex quota unavailable/);
  assert.doesNotMatch(output, new RegExp(key));
  assert.equal(readFileSync(path.join(f.cwd, 'calls'), 'utf8'), 'handoff\n');
  const defaultOutput = await f.run('hello\n/quit\n', { ECHO_CHAT_PROVIDER: 'codex' });
  assert.match(defaultOutput, /Offline Codex reply/);
  assert.equal(readFileSync(path.join(f.cwd, 'calls'), 'utf8'), 'handoff\nconversation\n');
});

test('installed AWF uses the child-only key, shared context and persistence with Chat Completions',
  { skip: !awf && 'AWF is unavailable' }, async t => {
    const f = fixture(t);
    f.fake('codex', `if (process.argv.includes('app-server')) process.exit(1); require('node:fs').writeFileSync(${JSON.stringify(path.join(f.cwd, 'unexpected-codex'))}, 'called'); process.exit(1)`);
    f.fake('tmux', "if (process.argv.includes('display-message')) console.log('@1');");
    f.fake('awf', `
      const assert = require('node:assert/strict');
      const fs = require('node:fs');
      const path = require('node:path');
      const args = process.argv.slice(2);
      const secret = process.env.OPENAI_API_KEY;
      assert.equal(process.env.ECHO_CHAT_API_KEY, undefined);
      if (secret) {
        assert.ok(!args.some(arg => arg.includes(secret)));
        assert.ok(!fs.readFileSync(args[args.indexOf('run') + 1], 'utf8').includes(secret));
      }
      const result = require('node:child_process').spawnSync(${JSON.stringify(awf)}, args, { encoding: 'utf8' });
      const storage = args[args.indexOf('--storage') + 1];
      for (const file of fs.readdirSync(storage, { recursive: true })) {
        const full = path.join(storage, file);
        if (secret && fs.statSync(full).isFile() && fs.readFileSync(full).includes(secret)) {
          fs.appendFileSync(${JSON.stringify(path.join(f.cwd, 'unexpected-storage'))}, file + '\\n');
        }
      }
      process.stdout.write(result.stdout);
      process.stderr.write(result.stderr);
      process.exit(result.status ?? 1);
    `);
    const requests = [];
    const server = createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = JSON.parse(Buffer.concat(chunks));
      requests.push({ path: req.url, auth: req.headers.authorization, body });
      res.setHeader('Content-Type', 'application/json');
      if (requests.length === 2) {
        res.writeHead(401);
        res.end(JSON.stringify({ error: { message: `Rejected ${key}` } }));
      } else if (requests.length === 3) {
        res.end(JSON.stringify({ choices: [{ message: {
          role: 'assistant', content: 'A plain reply from Gemini.',
        }, finish_reason: 'stop' }] }));
      } else {
        res.end(JSON.stringify({
          choices: [{ message: { role: 'assistant', content: JSON.stringify({
            reply: 'Offline compatible reply', summary: 'Saved summary',
            memories: [{ scope: 'personal', text: 'Likes offline tests' }],
          }) }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50 },
        }));
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    const store = new Store(f.data);
    t.after(() => store.close());
    store.set('workspacePersona', 'Speak plainly.');
    store.activateLorebook({ title: 'Test lorebook', scope: 'project',
      entries: [{ title: 'First turns', keywords: ['first'], text: 'Use fixture lore.' }],
    }, f.cwd);
    const output = await f.run('/remember Scoped reference\nfirst turn\nsecond turn\n/history\n/quit\n', {
      ECHO_CHAT_BASE_URL: `http://127.0.0.1:${server.address().port}/api/v1/`,
      ECHO_TMUX_SOCKET: 'offline-test', TMUX: 'offline-test', TMUX_PANE: '%1',
    });
    assert.match(output, /Offline compatible reply/);
    assert.match(output, /AWF compatible chat failed|AWF returned no usable Echo reply/);
    assert.doesNotMatch(output, new RegExp(key));
    assert.equal(requests.length, 2);
    for (const request of requests) {
      assert.equal(request.path, '/api/v1/chat/completions');
      assert.equal(request.auth, `Bearer ${key}`);
      assert.equal(request.body.model, model);
      assert.doesNotMatch(JSON.stringify(request.body), new RegExp(key));
    }
    const firstPrompt = requests[0].body.messages.map(m => m.content).join('\n');
    assert.match(firstPrompt, /"workspaceAccess":false/);
    const nextPrompt = requests[1].body.messages.map(m => m.content).join('\n');
    for (const value of ['You are Echo', 'Speak plainly.', 'Scoped reference', 'first turn', 'Use fixture lore.']) {
      assert.ok(firstPrompt.includes(value), value);
    }
    assert.match(nextPrompt, /Offline compatible reply/);
    assert.match(nextPrompt, /Saved summary/);
    assert.deepEqual(store.getMessages(f.id).map(row => row.text), ['first turn', 'Offline compatible reply']);
    assert.equal(store.getSession(f.id).summary, 'Saved summary');
    assert.equal(store.memories(f.cwd, { pending: true })[0]?.text, 'Likes offline tests');
    const keyless = await f.run('local turn\n/quit\n', {
      ECHO_CHAT_API_KEY: '',
      ECHO_CHAT_BASE_URL: `http://127.0.0.1:${server.address().port}/api/v1`,
    });
    assert.match(keyless, /A plain reply from Gemini/);
    assert.equal(store.getSession(f.id).summary, 'Saved summary');
    assert.equal(store.getMessages(f.id).at(-1).text, 'A plain reply from Gemini.');
    assert.equal(requests[2]?.auth, undefined);
    assert.equal(requests.length, 3);
    assert.throws(() => readFileSync(path.join(f.cwd, 'unexpected-storage')), { code: 'ENOENT' });
    assert.throws(() => readFileSync(path.join(f.cwd, 'unexpected-codex')), { code: 'ENOENT' });
  });
