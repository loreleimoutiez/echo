import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/store.mjs';

const launcher = fileURLToPath(new URL('../bin/echo-tui', import.meta.url));

function fixture(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'echo-chat-pty-'));
  t.after(() => rmSync(cwd, { force: true, recursive: true }));
  const bin = path.join(cwd, 'bin');
  const data = path.join(cwd, 'data');
  mkdirSync(bin);
  const id = `workspace-${createHash('sha256').update(cwd).digest('hex')}`;
  const store = new Store(data);
  store.session(id, 'Echo', cwd);
  for (let index = 0; index < 22; index++) store.message(id, 'user', `Earlier message ${index}`);
  store.message(id, 'assistant', 'Saved reply {red-fg}literal{/red-fg}\n\x1b]0;untrusted title\x07');
  store.close();
  writeFileSync(path.join(bin, 'codex'), '#!/bin/sh\nexit 71\n', { mode: 0o700 });
  writeFileSync(path.join(bin, 'awf'), `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv;
const request = JSON.parse(args[args.indexOf('--input') + 1].slice('context='.length));
if ((request.message === 'Retry once' && !fs.existsSync('retry-started')) || request.message === 'Edit this') {
  fs.writeFileSync('retry-started', '');
  console.error('context deadline exceeded');
  process.exit(1);
}
if (request.message === 'Cancel this turn') {
  fs.writeFileSync('cancel-started', '');
  setInterval(() => {}, 1000);
} else {
  const storage = args[args.indexOf('--storage') + 1];
  fs.mkdirSync(storage + '/states');
  fs.writeFileSync(storage + '/states/a.json', JSON.stringify({
    Status: 'completed', States: { reply: { JSON: { reply: 'Offline reply — ' + request.message } } }
  }));
  console.log('Workflow ID: a');
}
`, { mode: 0o700 });
  writeFileSync(path.join(bin, 'edit'), `#!/usr/bin/env python3
import sys, termios
assert termios.tcgetattr(0)[3] & termios.ICANON
print('Editor owns the terminal', flush=True)
input()
with open(sys.argv[1], 'w') as brief:
    brief.write('Edited brief')
`, { mode: 0o700 });
  return { cwd, data, id, env: {
    ...process.env, TERM: 'xterm-256color', TMUX: '', ECHO_TMUX_SOCKET: '',
    ECHO_CHAT_PROVIDER: 'codex', ECHO_CHAT_API_KEY: '', ELEVENLABS_API_KEY: '', ECHO_DATA_DIR: data,
    ECHO_NODE_BIN: process.execPath, VISUAL: path.join(bin, 'edit'),
    PATH: `${bin}:${process.env.PATH}`,
  } };
}

const ptyHarness = String.raw`
import fcntl, os, pty, re, select, signal, sqlite3, struct, subprocess, sys, termios, time

master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 25, 90, 0, 0))
original = termios.tcgetattr(slave)
p = subprocess.Popen([sys.argv[1], '_chat'], stdin=slave, stdout=slave, stderr=slave)
output = bytearray()

def collect(seconds=.1):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        ready, _, _ = select.select([master], [], [], max(0, end - time.monotonic()))
        if ready:
            output.extend(os.read(master, 65536))

def visible_writes():
    return re.sub(rb'\x1b\[(\d*)C', lambda match: b' ' * int(match[1] or b'1'), output)

def expect(value):
    end = time.monotonic() + 5
    while value not in visible_writes() and time.monotonic() < end:
        collect()
    assert value in visible_writes(), repr(value) + ' missing in ' + repr(output[-2800:])

def key(value):
    os.write(master, value)
    collect()

def resize(rows, cols):
    fcntl.ioctl(master, termios.TIOCSWINSZ, struct.pack('HHHH', rows, cols, 0, 0))
    p.send_signal(signal.SIGWINCH)
    collect()

def clear():
    collect()
    output.clear()

try:
    expect(b'F1 Help')
    assert b'\x1b[?1049h' in output
    assert b'\x1b[?2004h' in output
    expect(b'Saved reply {red-fg}literal{/red-fg}')
    assert b'\x1b]0;untrusted title' not in output
    if sys.argv[2] == 'settings':
        # Mouse discovery and activation from the settings header.
        key(b'Keep this draft')
        clear()
        key(b'\x1b[<0;74;1M\x1b[<0;74;1m')
        expect(b'Personality')
        key(b'\x1b[<0;5;2M\x1b[<0;5;2m')
        expect(b'View persona')
        key(b'\r')
        expect(b'Be a warm, candid')
        key(b'\x1b')
        key(b'\x1b[B\x1b[B\r')
        expect(b'Path to a Markdown or JSON persona')
        key(b'\x1b[200~new persona.md\x1b[201~\r')
        resize(25, 89)  # Redraw full lines after incremental terminal writes.
        expect(b'Personality preview')
        expect(b'Be practical.')
        key(b'\x1b')
        key(b'\x1b[B\r')
        expect(b'Personality activated.')
        clear()
        key(b'\x1b[<0;86;1M\x1b[<0;86;1m')
        expect(b'Favorites')
        clear()
        key(b'\x1b[<0;74;1M\x1b[<0;74;1m')
        resize(25, 90)  # Materialize the row after Blessed reuses cells from Workspace.
        expect(b'Personality')
        key(b'\t\t\t\r')
        expect(b'Invert colors: off')
        expect(b'Lagoon')
        key(b'\x1b[<0;5;6M\x1b[<0;5;6m')
        resize(26, 89)
        expect(b'Applied: Lagoon')
        key(b'\x1b[<0;5;2M\x1b[<0;5;2m')
        resize(25, 89)
        expect(b'Invert colors: on')
        key(b'\x1b')
        key(b'\x1b')
        clear()
        resize(6, 18)
        key(b'\x1b[17~')  # F6
        expect(b'Personality')
        key(b'\t\r\r')  # Memory, Review memories
        resize(25, 90)
        expect(b'Pending')
        key(b'\r')
        resize(26, 89)
        expect(b'Approve proposal')
        resize(26, 38)
        clear()
        key(b'\x1b[A\r')  # Read full memory from its one-line menu.
        expect(b'Full memory ending.')
        key(b'\x1b')
        key(b'\x1b')
        resize(26, 90)
        expect(b'[Approve]')
        key(b'a')  # Approve without opening a memory.
        resize(27, 89)
        expect(b'Memory accepted.')
        key(b'\x1b[<0;44;27M')  # Reject the next pending proposal with the footer button.
        resize(25, 90)
        expect(b'Memory removed.')
        key(b'\x1b')
        key(b'\t\r')
        resize(26, 89)
        expect(b'A suggestion')
        expect(b'Storage constraints')
        for _ in range(3):
            key(b'\x1b')
        resize(25, 90)
        key(b'\r')
        expect(b'Offline reply')
        key(b'/quit\r')
        p.wait(timeout=5)
        assert p.returncode == 0, repr(output[-2800:])
        assert termios.tcgetattr(slave) == original
        sys.exit(0)
    if sys.argv[2] == 'retry':
        key(b'Retry once\r')
        expect(b'did not finish in time')
        expect(b'[ Retry ]')
        key(b'\x1b[<0;5;25M')
        expect(b'Offline reply')
        key(b'Edit this\r')
        resize(25, 89)
        expect(b'[ Edit message ]')
        key(b'\x1b[<0;16;25M')
        key(b' now\r')
        with sqlite3.connect(os.path.join(os.environ['ECHO_DATA_DIR'], 'echo.sqlite')) as db:
            end = time.monotonic() + 5
            query = "SELECT text FROM messages WHERE role = 'user' AND (text LIKE 'Retry%' OR text LIKE 'Edit%') ORDER BY rowid"
            while len(db.execute(query).fetchall()) < 2 and time.monotonic() < end:
                collect()
            assert db.execute(query).fetchall() == [('Retry once',), ('Edit this now',)]
        key(b'/quit\r')
        assert p.wait(timeout=5) == 0
        sys.exit(0)
    if sys.argv[2] == 'paste':
        os.write(master, b'\x1b[20')
        time.sleep(.005)
        key(b'0~first line\r\nsecond line\x1b[201~')
        with sqlite3.connect(os.path.join(os.environ['ECHO_DATA_DIR'], 'echo.sqlite')) as db:
            query = "SELECT COUNT(*) FROM messages WHERE role = 'assistant' AND text LIKE 'Offline reply%'"
            assert db.execute(query).fetchone() == (0,)
            key(b'\r')
            end = time.monotonic() + 5
            while db.execute(query).fetchone() == (0,) and time.monotonic() < end:
                collect()
            assert db.execute(query).fetchone() == (1,)
        key(b'/quit\r')
        assert p.wait(timeout=5) == 0
        sys.exit(0)
    key(b'Cancel this turn\r')
    end = time.monotonic() + 5
    while not os.path.exists('cancel-started') and time.monotonic() < end:
        collect()
    assert os.path.exists('cancel-started')
    if sys.argv[2] == 'signal':
        p.send_signal(signal.SIGTERM)
    else:
        key(b'\x03')
        expect(b'Turn cancelled.')
        key('A caf'.encode())
        key(b'\x1b[<64;8;8M')  # Mouse wheel up in the transcript
        expect(b'Viewing earlier messages')
        key(b'\x1b[5~')  # Page Up
        resize(25, 89)  # Force full rows after blessed's incremental scroll output.
        expect(b'Viewing earlier messages')
        expect(b'Earlier message 14')
        key(b'\x1bOP')  # F1
        expect(b'Echo help')
        key(b'\x1b[6~')  # Page Down in help
        resize(25, 90)
        key(b'\x1b[6~')
        resize(25, 89)
        expect(b'/handoff-edit')
        key(b'\x1b')
        key(b'\x1b[6~')
        key(b'\x1b[6~')
        key('é!'.encode())
        key(b'\x1b[D\x7f')  # Delete the grapheme before the cursor.
        key('é'.encode() + b'\r')
        expect('Offline reply — A café!'.encode())
        clear()
        key(b'/help\r')
        expect(b'Echo help')
        resize(4, 14)
        clear()
        key(b'\x1b')
        resize(18, 59)
        expect(b'F1 Help')
        expect('Offline reply — A café!'.encode())
        clear()
        key(b'/handoff test\r')
        expect(b'Offline reply')
        key(b'/handoff-edit\r')
        expect(b'Editor owns the terminal')
        assert b'\x1b[?1049l' in output
        clear()
        resize(20, 61)
        assert not output, repr(output)
        key(b'\r')
        expect(b'Edited brief')
        assert b'\x1b[?1049h' in output
        assert b'\x1b[?2004h' in output
        key(b'/clear\r')
        clear()
        resize(25, 90)
        expect(b'F1 Help')
        assert b'Offline reply' not in output
        key(b'/history\r')
        resize(24, 89)
        expect('Offline reply — A café!'.encode())
        key(b'/quit\r')
    p.wait(timeout=5)
    expect(b'\x1b[?1049l')
    assert p.returncode == 0, repr(output[-2800:])
    assert termios.tcgetattr(slave) == original, 'TTY settings were not restored'
finally:
    if p.poll() is None:
        p.terminate()
        try:
            p.wait(timeout=2)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait()
    os.close(master)
    os.close(slave)
`;

function run(fixture, mode) {
  const { cwd, env } = fixture;
  const result = spawnSync('python3', ['-c', ptyHarness, launcher, mode], {
    cwd, env, encoding: 'utf8', timeout: 25000,
  });
  assert.equal(result.status, 0, result.error?.message || result.stderr);
}

test('Echo tab composes, scrolls, shows help, resizes and returns from an editor', t => {
  const project = fixture(t);
  run(project, 'chat');
  const store = new Store(project.data);
  try {
    assert.deepEqual(store.getMessages(project.id).slice(-3).map(({ text }) => text), [
      'Saved reply {red-fg}literal{/red-fg}\n\x1b]0;untrusted title\x07',
      'A café!', 'Offline reply — A café!',
    ]);
  } finally {
    store.close();
  }
});

test('Echo tab restores the terminal on SIGTERM during an offline turn', t => {
  run(fixture(t), 'signal');
});

test('Settings opens by mouse and keyboard, reviews data in a narrow terminal, and keeps the draft', t => {
  const project = fixture(t);
  writeFileSync(path.join(project.cwd, 'new persona.md'), 'Be practical.');
  const seed = new Store(project.data);
  seed.addMemory('Another suggestion', { scope: 'project', cwd: project.cwd, state: 'pending' });
  const suggestion = seed.addMemory('A suggestion that should wrap in a narrow Echo pane so every sentence stays readable. Full memory ending.', { scope: 'project', cwd: project.cwd, state: 'pending' });
  seed.set(`lastMemories:${project.id}`, JSON.stringify([{ id: suggestion, scope: 'project' }]));
  seed.set(`lastReferences:${project.id}`, JSON.stringify([{ title: 'Storage constraints', text: 'Keep data local.' }]));
  seed.close();
  run(project, 'settings');
  const store = new Store(project.data);
  try {
    assert.equal(store.getMessages(project.id).at(-1).text, 'Offline reply — Keep this draft');
    assert.equal(store.get('workspacePersona'), 'Be practical.');
    assert.equal(store.memories(project.cwd).length, 1);
    assert.equal(store.memories(project.cwd, { pending: true }).length, 0);
  } finally {
    store.close();
  }
});


test('bracketed paste preserves multiline drafts until Enter', t => {
  const project = fixture(t);
  run(project, 'paste');
  const store = new Store(project.data);
  try {
    assert.equal(store.getMessages(project.id).at(-2).text, 'first line\nsecond line');
  } finally {
    store.close();
  }
});


test('Echo retries or edits a failed turn without duplicate history', t => {
  run(fixture(t), 'retry');
});
