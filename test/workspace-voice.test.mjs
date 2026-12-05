import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/store.mjs';

const assistant = fileURLToPath(new URL('../src/workspace.mjs', import.meta.url));
const audio = new URL('../src/audio.mjs', import.meta.url).href;

function fixture(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'echo-voice-pty-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const bin = path.join(cwd, 'bin');
  mkdirSync(bin);
  function executable(name, code) {
    writeFileSync(path.join(bin, name), `#!${process.execPath}\n${code}`, { mode: 0o700 });
  }
  const log = "const fs = require('node:fs'); const log = text => fs.appendFileSync('events', text + '\\n');";
  executable('ffmpeg', `${log}
if (fs.existsSync('deny')) {
  console.error('Permission denied');
  process.exit(1);
}
log('capture');
fs.writeFileSync('capture-pid', String(process.pid));
fs.writeFileSync(process.argv.at(-1), Buffer.alloc(5000));
const timer = setInterval(() => {
  if (!fs.existsSync('silence')) return;
  fs.unlinkSync('silence');
  process.stderr.write('silence_start: 2.0\\n');
  clearInterval(timer);
}, 20);
process.stdin.on('data', () => { log('capture ended'); process.exit(0); });
`);
  executable('ffplay', `${log}
log('playback');
process.stderr.write('  0.02 M-A: 0.000 fd=0\\r');
const timer = setInterval(() => {
  if (!fs.existsSync('complete-playback')) return;
  fs.unlinkSync('complete-playback');
  log('playback ended');
  clearInterval(timer);
}, 20);
`);
  executable('codex', 'process.exit(71);');
  executable('awf', `${log}
const args = process.argv;
const {message} = JSON.parse(args[args.indexOf('--input') + 1].slice('context='.length));
log('AWF ' + message);
if (fs.existsSync('hold-awf')) {
  process.on('SIGTERM', () => { log('AWF cancelled'); process.exit(0); });
  setInterval(() => {}, 1000);
} else {
  const dir = args[args.indexOf('--storage') + 1] + '/states';
  fs.mkdirSync(dir);
  fs.writeFileSync(dir + '/a.json', JSON.stringify({
    Status: 'completed', States: { reply: { JSON: { reply: 'Reply to ' + message } } }
  }));
  console.log('Workflow ID: a');
}
`);
  writeFileSync(path.join(cwd, 'mock.mjs'), `
import { appendFileSync, existsSync, readFileSync, unlinkSync } from 'node:fs';
import assert from 'node:assert/strict';
import { Audio } from ${JSON.stringify(audio)};
const log = text => appendFileSync('events', text + '\\n');
async function wait(file, signal) {
  while (!existsSync(file)) {
    if (signal.aborted) {
      log(file + ' cancelled');
      signal.throwIfAborted();
    }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  unlinkSync(file);
}
Audio.prototype.client = () => ({
  speechToText: { async convert(request, {abortSignal}) {
    assert.equal(Object.hasOwn(request, 'languageCode'), false);
    log('transcribing');
    if (existsSync('hold-transcript')) await wait('complete-transcript', abortSignal);
    return { text: readFileSync('transcript', 'utf8') };
  } },
  textToSpeech: { async convert(_voice, request, {abortSignal}) {
    assert.equal(request.languageCode, undefined);
    log('synthesizing');
    await wait('complete-synthesis', abortSignal);
    return new Response('offline').body;
  } },
});
`);
  return { cwd, env: {
    ...process.env, TERM: 'xterm-256color', TMUX: '', ECHO_TMUX_SOCKET: '',
    ECHO_CHAT_PROVIDER: 'codex', ECHO_CHAT_API_KEY: '', ELEVENLABS_API_KEY: 'offline-voice-test', ECHO_DATA_DIR: path.join(cwd, 'data'),
    PATH: `${bin}:${process.env.PATH}`,
  } };
}

const harness = String.raw`
import fcntl, os, pty, re, select, signal, struct, subprocess, sys, termios, time
from pathlib import Path

master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 25, 100, 0, 0))
original = termios.tcgetattr(slave)
p = subprocess.Popen([sys.argv[1], '--import', './mock.mjs', sys.argv[2], '_chat'],
                     stdin=slave, stdout=slave, stderr=slave)
output = bytearray()
f2, f3, f4, esc, ctrl_c = b'\x1bOQ', b'\x1bOR', b'\x1bOS', b'\x1b', b'\x03'

def collect(seconds=.08):
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        ready, _, _ = select.select([master], [], [], max(0, deadline - time.monotonic()))
        if ready:
            output.extend(os.read(master, 65536))

def expect(value):
    def display():
        return re.sub(rb'\x1b\[(\d*)C', lambda m: b' ' * int(m[1] or b'1'), output)
    until(lambda: value in display(), value)

def key(value):
    os.write(master, value)
    collect()

def events():
    return Path('events').read_text().splitlines() if Path('events').exists() else []

def until(condition, detail):
    deadline = time.monotonic() + 5
    while not condition() and time.monotonic() < deadline:
        collect()
    assert condition(), (detail, events(), output[-2200:])

def count(event, n):
    until(lambda: events().count(event) == n, (event, n))

def mark(name, content=''):
    Path(name).write_text(content)

def quit():
    key(b'/quit\r')
    assert p.wait(timeout=5) == 0
    assert termios.tcgetattr(slave) == original

try:
    expect(b'F2 Mic')
    key(b'/display-status\r')
    expect(b'Idle status shown.')
    expect(b'F3 Call')
    assert events() == []
    exec(sys.argv[3])
finally:
    if p.poll() is None:
        p.send_signal(signal.SIGTERM)
        try:
            p.wait(timeout=5)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait()
    os.close(master)
    os.close(slave)
`;

function run(t, scenario) {
  const { cwd, env } = fixture(t);
  const result = spawnSync('python3', ['-c', harness, process.execPath, assistant, scenario], {
    cwd, env, encoding: 'utf8', timeout: 25000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  return cwd;
}

test('voice controls pause and resume one playback, then stop and replay the reply', t => {
  run(t, String.raw`
columns = 100
def redraw():
    global columns
    columns = 99 if columns == 100 else 100
    output.clear()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 25, columns, 0, 0))
    os.kill(p.pid, signal.SIGWINCH)
    collect()

key(b'Read this\r')
count('AWF Read this', 1)
expect(b'[ Play ]')
key(b'\x1b[<0;4;24M')
count('synthesizing', 1)
mark('complete-synthesis')
count('playback', 1)
redraw()
expect(b'[ Pause ]')
key(b'\x1b[<0;4;24M')
redraw()
expect(b'Voice paused')
key(b'\x1b[18~') # F7 resumes
redraw()
expect(b'[ Pause ]')
assert events().count('playback') == 1
key(b'\x1b[19~') # F8 stops
redraw()
expect(b'[ Play ]')
key(b'\x1b[18~') # F7 replays from the beginning
count('synthesizing', 2)
mark('complete-synthesis')
count('playback', 2)
mark('complete-playback')
count('playback ended', 1)
quit()
`);
});

test('manual recording appends to the draft and waits for an edited submission', t => {
  run(t, String.raw`
mark('transcript', 'bonjour')
key(b'Existing draft')
key(f2)
expect(b'Recording')
key(f2)
expect(b'Transcript ready')
assert events() == ['capture', 'capture ended', 'transcribing']
key(b'!\r')
count('AWF Existing draft bonjour!', 1)
expect(b'Reply to Existing draft bonjour!')
quit()
`);
});

test('call turns alternate capture, synthesis, and playback without overlap', t => {
  const cwd = run(t, String.raw`
mark('transcript', 'first turn')
key(b'/call\r')
expect(b'ends turn)')
mark('silence')
count('synthesizing', 1)
key(f2)
assert events().count('capture') == 1
mark('complete-synthesis')
count('playback', 1)
until(lambda: re.search('[⠁-⣿]', output.decode('utf-8', errors='ignore')), 'circular ripple')
key(f2)
assert events().count('capture') == 1
mark('complete-playback')
count('capture', 2)
mark('transcript', 'second turn')
key(f2)
count('synthesizing', 2)
mark('complete-synthesis')
count('playback', 2)
mark('complete-playback')
count('capture', 3)
key(b'next typed message')
output.clear()
key(f3)
expect(b'Ready')
assert events() == [
    'capture', 'capture ended', 'transcribing', 'AWF first turn',
    'synthesizing', 'playback', 'playback ended',
    'capture', 'capture ended', 'transcribing', 'AWF second turn',
    'synthesizing', 'playback', 'playback ended', 'capture'
]
key(b'\r')
count('AWF next typed message', 1)
expect(b'Reply to next typed message')
assert events().count('synthesizing') == 2
quit()
`);
  const store = new Store(path.join(cwd, 'data'));
  t.after(() => store.close());
  assert.equal(store.get('autoVoice'), 'false');
});

test('F4 sends the transcription without Enter and keeps the typed draft', t => {
  run(t, String.raw`
key(b'A separate typed draft')
mark('transcript', 'direct dictation')
key(f4)
count('capture', 1)
assert 'AWF direct dictation' not in events()
key(f4)
count('AWF direct dictation', 1)
expect(b'Reply to direct dictation')
mark('transcript', 'decide after recording')
key(f2)
count('capture', 2)
key(f4)
count('AWF decide after recording', 1)
expect(b'Reply to decide after recording')
assert 'synthesizing' not in events()
key(b'\r')
count('AWF A separate typed draft', 1)
expect(b'Reply to A separate typed draft')
quit()
`);
});

test('Escape, Ctrl-C, and SIGTERM cancel pending voice work', t => {
  run(t, String.raw`
mark('transcript', 'call text')
key(f3)
expect(b'ends turn)')
key(f2)
count('synthesizing', 1)
key(esc)
count('complete-synthesis cancelled', 1)
expect(b'Ready')
assert events().count('capture') == 1
assert 'playback' not in events()

mark('hold-transcript')
key(b'/mic\r')
count('capture', 2)
key(f2)
count('transcribing', 2)
key(ctrl_c)
count('complete-transcript cancelled', 1)
expect(b'Ready')
assert events().count('AWF call text') == 1
Path('hold-transcript').unlink()

mark('hold-awf')
key(f3)
count('capture', 3)
key(f2)
count('AWF call text', 2)
key(ctrl_c)
count('AWF cancelled', 1)
expect(b'Ready')
assert events().count('synthesizing') == 1

mark('deny')
key(f2)
expect(b'Microphone capture failed')
expect(b'Permission denied')
Path('deny').unlink()

key(f3)
count('capture', 4)
p.send_signal(signal.SIGTERM)
assert p.wait(timeout=5) == 0
assert termios.tcgetattr(slave) == original
assert events().count('capture') == 4
try:
    os.kill(int(Path('capture-pid').read_text()), 0)
except ProcessLookupError:
    pass
else:
    raise AssertionError('ffmpeg survived Echo shutdown')
`);
});

test('spoken volume changes the stored setting and an utterance ends the call', t => {
  const cwd = run(t, String.raw`
mark('transcript', 'Mets le volume à 150 pour cent')
key(b'/call\r')
expect(b'ends turn)')
mark('silence')
count('synthesizing', 1)
expect(b'Echo voice volume: 150%.')
mark('complete-synthesis')
count('playback', 1)
mark('complete-playback')
count('capture', 2)
mark('transcript', 'Raccroche')
key(f2)
count('synthesizing', 2)
mark('complete-synthesis')
count('playback', 2)
mark('complete-playback')
expect(b'Ready')
assert events().count('capture') == 2
assert not any(event.startswith('AWF ') for event in events())
quit()
`);
  const store = new Store(path.join(cwd, 'data'));
  t.after(() => store.close());
  assert.equal(store.get('voiceVolume'), '150');
});
