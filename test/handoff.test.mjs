import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { Store } from '../src/store.mjs';

const draft = '  # Draft\n\nKeep trailing spaces.  \n';
const edited = '--leading flags\n\t"quotes", café, and $(touch unexpected) `false` #{session_name}\r\n\n  Ends with \\;';
const clock = 'Ship the clock';
const assistant = new URL('../src/assistant.mjs', import.meta.url).href;
const loader = `
  export function resolve(specifier, context, next) {
    if (specifier === './audio.mjs') return { url: 'data:text/javascript,export class Audio { stopPlayback() {} async close() {} }', shortCircuit: true };
    return next(specifier, context);
  }
`;
const chat = `
  import { register } from 'node:module';
  register(${JSON.stringify('data:text/javascript,' + encodeURIComponent(loader))});
  await (await import(${JSON.stringify(assistant)})).chat();
`;

function fixture(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'echo-handoff-test-'));
  const socket = 'handoff';
  const bin = path.join(cwd, 'bin');
  const target = path.join(cwd, 'target #{pane_current_path} $(false);');
  const output = path.join(cwd, 'native.json');
  const data = path.join(cwd, 'data');
  const env = {
    ...process.env, ECHO_DATA_DIR: data, ECHO_TMUX_SOCKET: socket,
    TMUX: '', TMUX_TMPDIR: cwd, TMPDIR: cwd, PATH: `${bin}:${process.env.PATH}`, VISUAL: path.join(bin, 'edit'),
  };
  const tmux = (...args) => spawnSync('tmux', ['-L', socket, ...args], { cwd, env, encoding: 'utf8' });
  const store = new Store(data);
  t.after(() => {
    tmux('kill-server');
    store.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  mkdirSync(bin);
  mkdirSync(target);
  symlinkSync(target, path.join(cwd, 'selected project'));
  const id = `workspace-${createHash('sha256').update(cwd).digest('hex')}`;
  store.session(id, 'Echo', cwd);
  store.message(id, 'user', clock);
  store.summary(id, 'Agreed to build a prototype.');
  store.saveCard({ id: `vision-${id}`, title: 'Product vision', cwd, text: 'A simple desktop clock.' });
  store.saveCard({ title: 'Clock notes', keywords: 'clock', cwd, text: 'Use local time.' });

  function fake(name, source) {
    writeFileSync(path.join(bin, name), `#!${process.execPath}\nconst fs = require('node:fs');\n${source}`, { mode: 0o700 });
  }
  fake('awf', `
    const args = process.argv;
    const request = args[args.indexOf('--input') + 1].slice('context='.length);
    fs.writeFileSync('request.json', request);
    const storage = args[args.indexOf('--storage') + 1];
    fs.mkdirSync(storage + '/states');
    fs.writeFileSync(storage + '/states/a.json', JSON.stringify({
      Status: 'completed', States: { reply: { JSON: {
        reply: ${JSON.stringify(draft)}, summary: 'Unexpected summary',
        memories: [{ scope: 'project', text: 'Unexpected proposal' }],
      } } }
    }));
    console.log('Workflow ID: a');
  `);
  fake('codex', `
    fs.writeFileSync(${JSON.stringify(output)}, JSON.stringify({ cwd: process.cwd(), args: process.argv.slice(2) }));
  `);
  fake('edit', `
    const file = process.argv[2];
    if (fs.readFileSync(file, 'utf8') !== ${JSON.stringify(draft)} || (fs.statSync(file).mode & 0o077)) process.exit(1);
    fs.writeFileSync(file, ${JSON.stringify(edited)});
  `);
  const run = input => {
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', chat], {
      cwd, env, input, encoding: 'utf8', timeout: 10_000,
    });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    return result.stdout;
  };
  return { cwd, target, id, store, output, tmux, run };
}

test('draft and preview use project context without launching Codex or writing conversation state', t => {
  const f = fixture(t);
  const output = f.run('/handoff Focus on the prototype\n/handoff-preview\n/handoff-cancel\n/handoff-send\n/quit\n');
  assert.equal(output.split(draft).length - 1, 2);
  assert.doesNotMatch(output, /Brief sent to Codex|no server running|error connecting/);
  assert.ok(output.includes(f.cwd));
  assert.match(output, /Codex brief discarded/);
  assert.match(output, /Create a Codex brief/);
  assert.equal(existsSync(f.output), false);
  const request = JSON.parse(readFileSync(path.join(f.cwd, 'request.json'), 'utf8'));
  assert.equal(request.mode, 'handoff');
  assert.equal(request.message, 'Focus on the prototype');
  assert.equal(request.history[0].text, clock);
  assert.equal(request.productBrief, 'A simple desktop clock.');
  assert.equal(request.references[0].text, 'Use local time.');
  assert.deepEqual(f.store.getMessages(f.id).map(row => row.text), [clock]);
  assert.equal(f.store.getSession(f.id).summary, 'Agreed to build a prototype.');
  assert.deepEqual(f.store.memories(f.cwd, { pending: true }), []);
});

test('explicit send passes the exact edited multiline brief and resolved directory through tmux', async t => {
  const f = fixture(t);
  const server = f.tmux('-f', '/dev/null', 'new-session', '-d', '-s', 'echo');
  assert.equal(server.status, 0, server.stderr);
  const output = f.run('/handoff\n/handoff-target selected project\n/handoff-edit\n/handoff-send\n/handoff-preview\n/quit\n');
  assert.ok(output.includes(f.target));
  assert.ok(output.includes(edited));
  assert.match(output, /Brief sent to Codex.*Create a Codex brief/s);
  for (let attempt = 0; attempt < 100 && !existsSync(f.output); attempt++) await setTimeout(20);
  assert.deepEqual(JSON.parse(readFileSync(f.output, 'utf8')), { cwd: f.target, args: ['--', edited] });
  assert.equal(existsSync(path.join(f.target, 'unexpected')), false);
});

test('a failed tmux launch retains the draft and target', t => {
  const f = fixture(t);
  const output = f.run('/handoff\n/handoff-target selected project\n/handoff-send\n/handoff-preview\n/quit\n');
  assert.doesNotMatch(output, /Brief sent to Codex/);
  assert.match(output, /(?:no server running|error connecting)/);
  assert.equal(output.split(draft).length - 1, 3);
  assert.equal(output.split(f.target).length - 1, 2);
  assert.equal(existsSync(f.output), false);
});
