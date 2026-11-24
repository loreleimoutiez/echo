import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { Store } from '../src/store.mjs';
import { contextFor, defaultPersona } from '../src/assistant-context.mjs';
import { readLorebook, readPersona } from '../src/imports.mjs';
import { customizationCommands } from '../src/chat-customization.mjs';

const entry = (title, keywords = []) => ({ title, keywords, text: `About ${title}` });
const book = (scope = 'project') => ({
  title: 'Handbook',
  scope,
  entries: [entry('Overview'), entry('Launch', ['Déploy'])],
});

function fixture(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'echo-import-'));
  const data = path.join(cwd, 'data');
  let store = new Store(data);
  t.after(() => {
    store.close();
    rmSync(cwd, { recursive: true, force: true });
  });
  const output = [];
  return {
    cwd,
    data,
    output,
    get store() { return store; },
    reopen() { store.close(); store = new Store(data); },
    file(name, content) { writeFileSync(path.join(cwd, name), content); },
    command(name, value = '') { return customizationCommands(store, cwd, 'chat', output.push.bind(output))(name, value); },
    commands() { return customizationCommands(store, cwd, 'chat', output.push.bind(output)); },
  };
}

test('personality and voice edits validate, and activation saves the exact preview across restarts', t => {
  const f = fixture(t);
  const command = f.commands();
  const persona = '# Echo\n\nExplain tradeoffs.';
  f.file('working style.md', persona);
  command('persona-import', 'working style.md');
  assert.ok(f.output.at(-1).includes(persona));
  command('identity', '');
  assert.equal(f.output.at(-1), defaultPersona);
  f.file('working style.md', 'Different file contents');
  command('persona-activate', '');
  assert.throws(() => command('persona-activate', ''), /Preview/);
  assert.throws(() => command('identity', 'x'.repeat(4001)), /4000/);
  assert.throws(() => command('voice-id', 'invalid voice'), /voice ID/);
  command('voice-id', 'voice_123');
  f.reopen();
  assert.equal(f.store.get('workspacePersona'), persona);
  assert.equal(f.store.get('voiceId'), 'voice_123');
  assert.equal(f.store.get('voiceModel'), 'eleven_flash_v2_5');
  f.command('identity', 'Be direct.');
  assert.equal(f.store.get('workspacePersona'), 'Be direct.');
});

test('lorebooks preview, match, move between scopes, edit, and remove without changing legacy data', t => {
  const f = fixture(t);
  const { store, cwd } = f;
  const session = store.session('chat', 'Echo', cwd);
  store.saveCard({ id: 'legacy', title: 'Legacy note', text: 'Keep this', cwd });
  store.saveCard({ id: 'vision-chat', title: 'Product vision', text: 'Brief', cwd });
  const approved = store.addMemory('Approved fact', { cwd });
  store.addMemory('Pending fact', { cwd, state: 'pending' });
  store.message(session.id, 'user', 'History');
  const command = f.commands();
  f.file('book.json', JSON.stringify(book()));
  command('lorebook-import', 'book.json');
  assert.match(f.output.at(-1), /Overview.*always/s);
  assert.deepEqual(store.lorebooks(cwd), []);
  command('lorebook-activate', '');
  const [saved] = store.lorebooks(cwd);
  const [overview, launch] = store.loreEntries(saved.id);
  assert.deepEqual(store.lorebooks('/other'), []);
  assert.throws(() => store.removeLorebook(saved.id, '/other'), /unavailable/);
  assert.throws(() => store.changeLoreEntry(launch.id, '/other'), /unavailable/);
  command('lorebooks', '');
  assert.ok(f.output.at(-1).includes(launch.id));
  const references = query => contextFor(store, session, query).references.map(ref => ref.title);
  assert.deepEqual(references('unrelated'), ['Overview', 'Legacy note']);
  assert.deepEqual(references('DEPLOYMENT'), ['Launch', 'Overview', 'Legacy note']);

  command('lorebook-edit', `${saved.id} personal Shared notes`);
  assert.equal(store.lorebooks('/other')[0].title, 'Shared notes');
  assert.equal(store.cards('/other').length, 2);
  command('lore-entry-edit', `${launch.id} ${JSON.stringify(entry('Release', ['ship']))}`);
  assert.deepEqual(references('deploy'), ['Overview', 'Legacy note']);
  assert.deepEqual(references('ship'), ['Release', 'Overview', 'Legacy note']);
  command('lore-entry-remove', overview.id);
  assert.equal(store.card(overview.id), undefined);
  command('lorebook-remove', saved.id);
  assert.deepEqual(store.lorebooks(cwd), []);
  assert.deepEqual(references('ship'), ['Legacy note']);
  const context = contextFor(store, session, 'ship');
  assert.equal(context.productBrief, 'Brief');
  assert.deepEqual(context.memories, [{ id: approved, scope: 'project', text: 'Approved fact' }]);
  assert.deepEqual(context.history, [{ role: 'user', text: 'History' }]);
});

test('malformed, oversized, and non-text inputs cannot activate, and a partial activation rolls back', t => {
  const f = fixture(t);
  const command = f.commands();
  f.file('invalid.md', Buffer.from([0xff]));
  assert.throws(() => command('persona-import', 'invalid.md'));
  f.file('big.md', 'a'.repeat(16001));
  assert.throws(() => command('persona-import', 'big.md'), /16000/);
  f.file('control.md', 'Hello\0');
  assert.throws(() => command('persona-import', 'control.md'), /valid text/);
  assert.throws(() => command('persona-activate', ''), /Preview/);
  assert.equal(f.store.get('workspacePersona'), '');

  f.file('book.json', JSON.stringify(book()));
  command('lorebook-import', 'book.json');
  f.file('invalid.json', JSON.stringify({ ...book(), entries: [entry('Valid'), entry('Bad', ['x,y'])] }));
  assert.throws(() => command('lorebook-import', 'invalid.json'), /comma/);
  assert.throws(() => command('lorebook-activate', ''), /Preview/);
  command('lorebook-import', 'book.json');
  f.store.db.exec(`CREATE TRIGGER fail_entry BEFORE INSERT ON cards
    WHEN new.title='Launch' BEGIN SELECT RAISE(ABORT, 'simulated failure'); END;`);
  assert.throws(() => command('lorebook-activate', ''), /simulated failure/);
  assert.deepEqual(f.store.lorebooks(f.cwd), []);
  assert.deepEqual(f.store.cards(f.cwd), []);
  f.store.db.exec('DROP TRIGGER fail_entry');
  command('lorebook-activate', '');
  assert.equal(f.store.cards(f.cwd).length, 2);
});

test('JSON exports round trip and exclusively create private files', t => {
  const f = fixture(t);
  const command = f.commands();
  const persona = { version: 1, name: 'Work Echo', instructions: 'Think aloud.\nCheck assumptions.', voiceId: 'voice_123' };
  f.file('persona.json', JSON.stringify(persona));
  command('persona-import', 'persona.json');
  command('persona-activate', '');
  command('persona-export', 'saved persona.json');
  const { cwd, store } = f;
  const personaFile = path.join(cwd, 'saved persona.json');
  assert.equal(statSync(personaFile).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(readFileSync(personaFile)), persona);
  const { version, ...profile } = persona;
  assert.deepEqual(readPersona(cwd, 'saved persona.json'), profile);
  assert.throws(() => command('persona-export', ''), /new .json/);
  assert.throws(() => command('persona-export', 'saved persona.json'), { code: 'EEXIST' });
  symlinkSync(path.join(cwd, 'missing.json'), path.join(cwd, 'link.json'));
  assert.throws(() => command('persona-export', 'link.json'), { code: 'EEXIST' });

  const id = store.activateLorebook(book('personal'), cwd);
  command('lorebook-export', `${id} shared notes.json`);
  const bookFile = path.join(cwd, 'shared notes.json');
  assert.equal(statSync(bookFile).mode & 0o777, 0o600);
  assert.deepEqual(readLorebook(cwd, 'shared notes.json'), book('personal'));
  assert.throws(() => command('lorebook-export', `${id} shared notes.json`), { code: 'EEXIST' });
  assert.deepEqual(JSON.parse(readFileSync(bookFile)), book('personal'));
  const projectId = store.activateLorebook(book(), cwd);
  const outsideProject = customizationCommands(store, path.join(cwd, 'other'), 'chat', () => {});
  assert.throws(() => outsideProject('lorebook-export', `${projectId} hidden.json`), /unavailable/);
});

test('chat reports the post-budget AWF references after a successful turn and preserves them after failure', t => {
  const f = fixture(t);
  const bin = path.join(f.cwd, 'bin');
  mkdirSync(bin);
  f.file('bin/codex', '#!/bin/sh\nexit 0\n');
  f.file('bin/awf', `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv;
const payload = args[args.indexOf('--input') + 1].slice('context='.length);
const context = JSON.parse(payload);
if (context.message === 'fail') process.exit(1);
const storage = args[args.indexOf('--storage') + 1];
fs.mkdirSync(storage + '/states');
if (context.message === 'quota error') {
  fs.writeFileSync(storage + '/states/a.json', JSON.stringify({
    Status: 'failed', States: { reply: { Error: 'step execution failed' } }
  }));
  console.log('Workflow ID: a');
  console.error('429 Too Many Requests: synthetic private payload');
  process.exit(1);
}
fs.writeFileSync('sent.json', payload);
fs.writeFileSync(storage + '/states/a.json', JSON.stringify({
  Status: 'completed', States: { reply: { JSON: { reply: 'Offline reply' } } }
}));
console.log('Workflow ID: a');
`);
  for (const name of ['awf', 'codex']) chmodSync(path.join(bin, name), 0o700);
  const id = `workspace-${createHash('sha256').update(f.cwd).digest('hex')}`;
  f.store.session(id, 'Echo', f.cwd);
  const memory = f.store.addMemory('A project constraint', { scope: 'project', cwd: f.cwd });
  f.store.approve(memory);
  f.store.set('workspacePersona', '界'.repeat(4000));
  f.store.set('workspaceProfile', '界'.repeat(4000));
  f.store.saveCard({ id: `vision-${id}`, title: 'Brief', cwd: f.cwd, text: '界'.repeat(8000) });
  f.store.activateLorebook({
    ...book(),
    entries: ['Dropped reference', 'Third', 'Second', 'First'].map(title => ({
      ...entry(title), text: '界'.repeat(1500),
    })),
  }, f.cwd);
  const assistant = new URL('../src/assistant.mjs', import.meta.url).href;
  const loader = `
    export function resolve(specifier, context, next) {
      if (specifier === './audio.mjs') return { url: 'data:text/javascript,export class Audio { stopPlayback() {} async close() {} }', shortCircuit: true };
      return next(specifier, context);
    }
  `;
  const script = `
    import { register } from 'node:module';
    register(${JSON.stringify('data:text/javascript,' + encodeURIComponent(loader))});
    await (await import(${JSON.stringify(assistant)})).chat();
  `;
  const run = input => spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: f.cwd,
    input,
    encoding: 'utf8',
    env: { ...process.env, ECHO_DATA_DIR: f.data, ECHO_CHAT_PROVIDER: 'codex', PATH: `${bin}:${process.env.PATH}` },
  });
  const result = run('\x01'.repeat(7500) + 'message\nfail\nquota error\n/references-used\n/quit\n');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Offline reply/);
  assert.match(result.stdout, /The AWF workflow failed/);
  assert.match(result.stdout, /Codex reported a usage limit/);
  assert.doesNotMatch(result.stdout, /synthetic private payload/);
  assert.match(result.stdout, /First/);
  assert.doesNotMatch(result.stdout, /Dropped reference/);
  const sent = JSON.parse(readFileSync(path.join(f.cwd, 'sent.json'), 'utf8'));
  assert.ok(sent.references.length > 0 && sent.references.length < 4);
  assert.deepEqual(JSON.parse(f.store.get(`lastReferences:${id}`)), sent.references);
  assert.ok(sent.memories.some(row => row.id === memory));
  assert.deepEqual(JSON.parse(f.store.get(`lastMemories:${id}`)),
    sent.memories.map(({ id, scope }) => ({ id, scope })));
  assert.equal(f.store.getMessages(id).length, 2);
  assert.match(run('/references-used\n/quit\n').stdout, /First/);
});
