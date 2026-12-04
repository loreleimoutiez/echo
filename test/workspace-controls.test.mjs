import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Audio } from '../src/audio.mjs';
import { savedTabArgs } from '../src/workspace-restore.mjs';
import { Store } from '../src/store.mjs';

const launcher = fileURLToPath(new URL('../bin/echo-tui', import.meta.url));
const config = fileURLToPath(new URL('../workspace.tmux.conf', import.meta.url));

function fixture(t) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'echo-controls-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const data = path.join(cwd, 'data');
  const store = new Store(data);
  t.after(() => store.close());
  const bin = path.join(cwd, 'bin');
  mkdirSync(bin);
  const env = {
    ...process.env, TERM: 'xterm-256color', TMUX: '', DISPLAY: '', WAYLAND_DISPLAY: '', ECHO_TMUX_SOCKET: 'test-workspace',
    ECHO_DATA_DIR: data, ECHO_NODE_BIN: process.execPath, ECHO_CHAT_PROVIDER: 'codex',
    ECHO_CHAT_API_KEY: '', PATH: `${bin}:${process.env.PATH}`,
  };
  function stub(name, body) {
    writeFileSync(path.join(bin, name), `#!${process.execPath}\n${body}`, { mode: 0o700 });
  }
  stub('codex', 'process.exit(99)');
  stub('awf', 'process.exit(99)');
  return { cwd, store, env, stub };
}

test('theme and custom accent are persisted across Echo launches', t => {
  const { cwd, store, env } = fixture(t);
  const run = input => spawnSync(launcher, ['_chat'], { cwd, env, input, encoding: 'utf8' });
  const set = run('/theme cranberry\n/theme-accent #89c5ee\n/theme-invert\n/theme unknown\n/quit\n');
  assert.equal(set.status, 0, set.stderr);
  assert.match(set.stdout, /Choose a theme/);
  const reopened = run('/theme\n/theme-accent\n/quit\n');
  assert.match(reopened.stdout, /Theme: cranberry/);
  assert.match(reopened.stdout, /Accent: #89c5ee/);
  assert.equal(store.get('workspaceTheme'), 'cranberry');
  assert.equal(store.get('workspaceThemeInverted'), 'true');
});

test('the command warns, rejects an inexact confirmation, and resets only Echo conversation data', t => {
  const { cwd, store, env } = fixture(t);
  for (const [id, directory] of [['old-one', cwd], ['old-two', '/elsewhere']]) {
    store.session(id, 'Old title', directory);
    store.summary(id, 'Old summary');
    store.message(id, 'assistant', 'oldsearchterm');
    store.set(`lastReferences:${id}`, 'old reference');
    store.set(`lastMemories:${id}`, 'old memory');
  }
  store.db.exec("INSERT INTO message_search VALUES ('orphan', 'stale index')");
  store.set('workspacePersona', 'Synthetic persona');
  store.set('workspaceProfile', 'Synthetic profile');
  store.set('autoVoice', 'true');
  store.saveCard({ id: 'vision-old-one', title: 'Vision', text: 'Keep it', cwd });
  const lore = store.activateLorebook({
    title: 'Synthetic lore', scope: 'project', entries: [{ title: 'Entry', text: 'Keep lore', keywords: [] }],
  }, cwd);
  const personal = store.addMemory('Keep personal', { scope: 'personal', source: 'old-one' });
  const project = store.addMemory('Keep pending', { cwd, state: 'pending', source: 'old-two' });
  const preserved = [store.memory(personal), store.memory(project), store.card('vision-old-one'), store.loreEntries(lore)];
  const native = path.join(cwd, 'native-session.jsonl');
  writeFileSync(native, 'native data');
  const run = input => {
    const result = spawnSync(launcher, ['_chat'], { cwd, env, input, encoding: 'utf8', timeout: 10000 });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Permanently delete ALL Echo conversations/);
    return result.stdout;
  };
  assert.match(run('/reset-conversations\nRESET CONVERSATIONS \n/quit\n'), /Reset cancelled/);
  assert.equal(store.search('oldsearchterm').length, 2);
  assert.equal(store.getSession('old-two').summary, 'Old summary');
  assert.match(run('/reset-conversations\nRESET CONVERSATIONS\n/speak\n/quit\n'), /There is no reply to play/);
  assert.equal(store.sessions().length, 1);
  assert.equal(store.sessions()[0].cwd, cwd);
  assert.equal(store.sessions()[0].summary, '');
  assert.deepEqual(store.db.prepare('SELECT * FROM messages').all(), []);
  assert.deepEqual(store.db.prepare('SELECT * FROM message_search').all(), []);
  assert.equal(store.get('lastReferences:old-one'), '');
  assert.equal(store.get('lastReferences:old-two'), '');
  assert.equal(store.get('lastMemories:old-one'), '');
  assert.equal(store.get('workspacePersona'), 'Synthetic persona');
  assert.equal(store.get('workspaceProfile'), 'Synthetic profile');
  assert.equal(store.get('autoVoice'), 'true');
  assert.deepEqual([store.memory(personal), store.memory(project), store.card('vision-old-one'), store.loreEntries(lore)], preserved);
  assert.equal(readFileSync(native, 'utf8'), 'native data');
});

test('a failed reset rolls back the transcript, search index and generation', t => {
  const { cwd, store } = fixture(t);
  store.session('old', 'Old title', cwd);
  store.message('old', 'assistant', 'searchable');
  store.set('lastReferences:old', 'Old reference');
  const generation = store.conversationGeneration();
  store.db.exec(`CREATE TEMP TRIGGER reject_reset BEFORE DELETE ON sessions
    BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END;`);
  assert.throws(() => store.resetConversations(), /synthetic failure/);
  assert.equal(store.search('searchable').length, 1);
  assert.equal(store.get('lastReferences:old'), 'Old reference');
  assert.equal(store.conversationGeneration(), generation);
});

test('an offline AWF response finishing after a reset cannot recreate conversation state', async t => {
  const { cwd, store, env, stub } = fixture(t);
  stub('awf', `
const fs = require('node:fs');
const args = process.argv;
const storage = args[args.indexOf('--storage') + 1];
fs.writeFileSync('started', '');
const timer = setInterval(() => {
  if (!fs.existsSync('release')) return;
  clearInterval(timer);
  fs.mkdirSync(storage + '/states');
  fs.writeFileSync(storage + '/states/a.json', JSON.stringify({
    Status: 'completed', States: { reply: { JSON: {
      reply: 'Old reply', summary: 'Old summary', memories: [{ scope: 'personal', text: 'Old proposal' }],
    } } },
  }));
  console.log('Workflow ID: a');
}, 10);
`);
  const child = spawn(launcher, ['_chat'], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  t.after(() => { child.kill(); });
  const finished = once(child, 'close');
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stdin.end('Old prompt\n/quit\n');
  const started = path.join(cwd, 'started');
  const deadline = Date.now() + 5000;
  while (!existsSync(started) && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.ok(existsSync(started), 'The stub AWF turn started');
  store.resetConversations();
  writeFileSync(path.join(cwd, 'release'), '');
  assert.equal((await finished)[0], 0);
  assert.doesNotMatch(output, /Old reply/);
  assert.deepEqual(store.db.prepare('SELECT * FROM messages').all(), []);
  assert.deepEqual(store.memories(cwd, { pending: true }), []);
  assert.deepEqual(store.db.prepare("SELECT * FROM settings WHERE key GLOB 'lastReferences:*'").all(), []);
});

test('the AWF chat saves new durable memories automatically and can still require review', t => {
  const { cwd, env, store, stub } = fixture(t);
  stub('awf', `
const fs = require('node:fs');
const args = process.argv;
const request = JSON.parse(args[args.indexOf('--input') + 1].slice('context='.length));
const storage = args[args.indexOf('--storage') + 1];
fs.mkdirSync(storage + '/states');
const text = request.message === 'review it' ? 'Prefer short names.' : 'Prefer short examples.';
const memories = request.message === 'update it'
  ? [{ scope: 'project', text: 'Use tested examples.', replaces: request.memories.find(row => row.scope === 'project')?.id }]
  : [{ scope: 'project', text }, { scope: 'project', text: text.toUpperCase() + '!' }];
fs.writeFileSync(storage + '/states/a.json', JSON.stringify({
  Status: 'completed', States: { reply: { JSON: {
    reply: 'Okay.', memories,
  } } },
}));
console.log('Workflow ID: a');
`);
  const run = spawnSync(launcher, ['_chat'], {
    cwd, env, input: 'remember it\nremember it again\nupdate it\n/memory-mode review\nreview it\n/quit\n', encoding: 'utf8',
  });
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.stdout.match(/Saved 1 new memory/g)?.length, 1);
  assert.match(run.stdout, /Updated 1 project memory/);
  assert.deepEqual(store.memories(cwd).map(row => row.text), ['Use tested examples.']);
  assert.deepEqual(store.memories(cwd, { pending: true }).map(row => row.text), ['Prefer short names.']);
});

test('fullscreen workspace buttons launch tabs and Escape cancels the reset dialog', t => {
  const { cwd, store, env, stub } = fixture(t);
  const selected = path.join(cwd, 'selected directory');
  mkdirSync(selected);
  store.session('seed', 'Keep until confirmed', cwd);
  store.message('seed', 'assistant', 'Synthetic transcript');
  stub('tmux', "require('node:fs').appendFileSync('launches', JSON.stringify(process.argv.slice(2)) + '\\n');");
  const result = spawnSync('python3', ['-c', String.raw`
import fcntl, os, pty, re, select, sqlite3, struct, subprocess, sys, termios, time

master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 12, 50, 0, 0))
child = subprocess.Popen([sys.argv[1], '_chat'], stdin=slave, stdout=slave, stderr=slave)
output = bytearray()

def visible_writes():
    return re.sub(rb'\x1b\[(\d*)C', lambda match: b' ' * int(match[1] or b'1'), output)

def expect(*texts):
    deadline = time.monotonic() + 4
    while not all(text in visible_writes() for text in texts) and time.monotonic() < deadline:
        ready, _, _ = select.select([master], [], [], .1)
        if ready:
            output.extend(os.read(master, 65536))
    assert all(text in visible_writes() for text in texts), (texts, repr(output[-1600:]))
    output.clear()

def keys(text):
    os.write(master, text)

def click(x, y):
    keys(f'\x1b[<0;{x};{y}M\x1b[<0;{x};{y}m'.encode())

try:
    expect(b'Workspace')
    keys(b'\x1b[17~')  # F6
    expect(b'Display')
    click(5, 9)
    expect(b'System summary: off', b'Usage quotas: off')
    click(5, 2)
    expect(b'System summary shown.')
    keys(b'\x1b')
    expect(b'System summary: on')
    keys(b'\x1b')
    expect(b'Display')
    keys(b'\x1b')
    expect(b'Profile: Default')
    click(5, 2)
    expect(b'Project filesystem:', b'Memory:', b'% used')
    keys(b'\x1b')
    expect(b'Profile: Default')
    click(45, 1)
    expect(b'Favorites')
    click(5, 3)  # Shell
    expect(b'Open Shell')
    keys(b'\r')
    expect(b'F5 Workspace')
    click(45, 1)
    expect(b'Favorites')
    keys(b'\x1b[B\r')  # Shell
    expect(b'Open Shell')
    keys(b'\x1b[200~selected directory\x1b[201~\x13')
    expect(b'saved.')
    keys(b'\x1b')
    expect(b'[ Shell ]')
    keys(b'2')
    expect(b'Open Shell')
    click(5, 6)
    expect(b'/tmp/echo-controls-')
    keys(b'\r')
    expect(b'F5 Workspace')
    click(45, 1)
    expect(b'Favorites')
    click(5, 2)  # Echo
    expect(b'Open Echo')
    keys(b'\r')
    expect(b'F5 Workspace')
    click(45, 1)
    expect(b'Favorites')
    keys(b'3')
    expect(b'Add folder favorite')
    keys(b'\r')
    expect(b'Type or paste a folder path')
    keys(b'.\r')
    expect(b'Folder added')
    keys(b'\x1b[17~')  # F6
    expect(b'Reset conversations')
    click(5, 7)
    expect(b'Permanently delete ALL Echo conversations')
    keys(b'RESET CONVERSATIONS')
    keys(b'\x1b')
    time.sleep(.15)
    with sqlite3.connect(os.path.join(os.environ['ECHO_DATA_DIR'], 'echo.sqlite')) as db:
        assert db.execute("SELECT count(*) FROM messages").fetchone() == (1,)
    keys(b'/reset-conversations\r')
    expect(b'Permanently delete ALL Echo conversations')
    keys(b'RESET CONVERSATIONS\r')
    expect(b'Echo conversations reset.')
    keys(b'/quit\r')
    assert child.wait(timeout=4) == 0
finally:
    if child.poll() is None:
        child.kill()
        child.wait()
    os.close(slave)
    os.close(master)
`, launcher], { cwd, env, encoding: 'utf8', timeout: 16000 });
  if (result.error?.code === 'ENOENT') return t.skip('Python is unavailable for the PTY test.');
  assert.equal(result.status, 0, result.stderr || result.error);
  assert.deepEqual(readFileSync(path.join(cwd, 'launches'), 'utf8').trim().split('\n').map(JSON.parse)
    .filter(args => args.includes('new-window')), [
    ['-L', 'test-workspace', 'new-window', '-t', 'echo:', '-c', cwd, '-n', 'Shell'],
    ['-L', 'test-workspace', 'new-window', '-t', 'echo:', '-c', selected, '-n', 'Shell'],
    ['-L', 'test-workspace', 'new-window', '-t', 'echo:', '-c', cwd, '-n', 'Echo', 'echo-tui', '_chat'],
  ]);
  assert.deepEqual(store.db.prepare('SELECT * FROM messages').all(), []);
  assert.deepEqual(JSON.parse(store.get('workspaceFavorites')), [cwd, selected]);
});

test('the private tmux workspace enables status-tab clicks and keeps keyboard launch bindings', t => {
  const { cwd } = fixture(t);
  const socket = path.join(cwd, 'tmux socket');
  const run = (...args) => spawnSync('tmux', ['-S', socket, ...args], {
    encoding: 'utf8', env: { ...process.env, PATH: `${path.dirname(launcher)}:${process.env.PATH}`,
      ECHO_NODE_BIN: process.execPath, TMUX: '' },
  });
  const detachedConfig = path.join(cwd, 'tmux.conf');
  writeFileSync(detachedConfig, readFileSync(config, 'utf8') + '\nset -g exit-unattached off\n');
  const start = run('-f', detachedConfig, 'new-session', '-ds', 'echo', '-n', 'Echo', 'sleep 30');
  if (start.error?.code === 'ENOENT') return t.skip('tmux is unavailable.');
  t.after(() => run('kill-server'));
  assert.equal(start.status, 0, start.stderr);
  assert.equal(run('show-options', '-gv', 'mouse').stdout.trim(), 'on');
  assert.match(run('list-keys', '-T', 'root', 'MouseDown1Status').stdout, /select-window -t =/);
  assert.match(run('list-keys', '-T', 'root', 'MouseDown1Pane').stdout, /send-keys -M/);
  for (const key of ['t', 'C', 'e']) {
    assert.match(run('list-keys', '-T', 'prefix', key).stdout, /new-window/);
  }
  const second = run('new-window', '-d', '-t', 'echo:', '-n', 'Shell', 'sleep 30');
  assert.equal(second.status, 0, second.stderr);
  assert.equal(run('new-window', '-d', '-t', 'echo:4', '-n', 'Third', 'sleep 30').status, 0);
  const click = spawnSync('python3', ['-c', String.raw`
import fcntl, os, pty, select, struct, subprocess, sys, termios, time
socket = sys.argv[1]
master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 26, 120, 0, 0))
client = subprocess.Popen(['tmux', '-S', socket, 'attach-session', '-t', 'echo'],
                          stdin=slave, stdout=slave, stderr=slave)
try:
    output = bytearray()
    deadline = time.monotonic() + 4
    while b'1:Shell' not in output and time.monotonic() < deadline:
        if select.select([master], [], [], .1)[0]:
            output.extend(os.read(master, 65536))
    assert b'1:Shell' in output, repr(output)
    os.write(master, b'\x1b[<0;14;1M\x1b[<0;14;1m')
    while time.monotonic() < deadline:
        name = subprocess.check_output(['tmux', '-S', socket, 'display-message', '-p', '#{window_name}'])
        if name.strip() == b'Shell':
            break
        time.sleep(.05)
    else:
        raise AssertionError('Click did not select the Shell tab')

    def move(x, key, expected):
        time.sleep(.6)
        os.write(master, f'\x1b[<2;{x};1M\x1b[<2;{x};1m'.encode())
        time.sleep(.2)
        os.write(master, key)
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            order = subprocess.check_output(['tmux', '-S', socket, 'list-windows', '-F', '#{window_name}'])
            if order.splitlines() == expected:
                break
            time.sleep(.05)
        else:
            raise AssertionError((expected, order))
        active = subprocess.check_output(['tmux', '-S', socket, 'display-message', '-p', '#{window_name}'])
        assert active.strip() == b'Shell', active

    move(5, b'r', [b'Shell', b'Echo', b'Third'])
    move(14, b'r', [b'Shell', b'Third', b'Echo'])
    move(26, b'l', [b'Shell', b'Echo', b'Third'])
finally:
    client.terminate()
    client.wait(timeout=4)
    os.close(slave)
    os.close(master)
`, socket], { env: { ...process.env, TERM: 'xterm-256color', TMUX: '' }, encoding: 'utf8', timeout: 10000 });
  if (click.error?.code === 'ENOENT') return;
  assert.equal(click.status, 0, click.stderr || click.error);
});

test('Codex uses a saved title only when resuming a specific session', () => {
  const id = '12345678-1234-1234-1234-123456789abc';
  const favorite = { name: 'Project A', mode: 'codex', directory: process.cwd() };
  const [, , , pickerTitle, ...picker] = savedTabArgs(favorite);
  assert.equal(pickerTitle, 'Codex');
  assert.deepEqual(picker.slice(-2), ['codex', 'resume']);
  const [, , , exactTitle, ...exact] = savedTabArgs({ ...favorite, id });
  assert.equal(exactTitle, 'Project A');
  assert.deepEqual(exact.slice(-3), ['codex', 'resume', id]);
});

test('closing the terminal window keeps live tabs for the next launch', t => {
  const { cwd, env } = fixture(t);
  if (spawnSync('tmux', ['-V']).error?.code === 'ENOENT') return t.skip('tmux is unavailable.');
  const result = spawnSync('python3', ['-c', String.raw`
import fcntl, os, pathlib, pty, select, struct, subprocess, sys, termios, time

def start(*args):
    pid, fd = pty.fork()
    if not pid:
        fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack('HHHH', 24, 90, 0, 0))
        os.execv(sys.argv[1], [sys.argv[1], *args])
    return pid, fd

def wait_for(predicate, message, terminal=None):
    output = bytearray()
    limit = time.monotonic() + 8
    while time.monotonic() < limit:
        if terminal is not None and select.select([terminal], [], [], .05)[0]:
            try:
                output.extend(os.read(terminal, 65536))
            except OSError:
                terminal = None
        found = predicate()
        if found:
            return found
        time.sleep(.05)
    raise AssertionError((message, output[-1000:]))

def run(*args):
    return subprocess.run(['tmux', '-S', str(socket), *args], capture_output=True, text=True)

root = pathlib.Path(os.environ['TMUX_TMPDIR'])
pid, fd = start()
try:
    socket = wait_for(lambda: next((p for p in root.glob('tmux-*/echo-*') if p.is_socket() and not p.name.endswith('-dock')), None), 'Socket not created', fd)
    def attached():
        return run('list-clients', '-t', 'echo', '-F', '#{client_session}').stdout.strip() == 'echo'
    wait_for(attached, 'Client did not attach', fd)
    assert run('new-window', '-n', 'Still running', 'sleep 20').returncode == 0
    original = run('display-message', '-p', '-t', 'echo:1.0', '#{pane_pid}').stdout.strip()
    assert original.isdigit(), original
    os.close(fd)
    wait_for(lambda: not attached(), 'Client stayed attached')
    assert run('has-session', '-t', 'echo').returncode == 0
    wait_for(lambda: os.waitpid(pid, os.WNOHANG)[0], 'Launcher did not exit')
    pid, fd = start()
    wait_for(attached, 'Client did not reattach', fd)
    assert run('display-message', '-p', '-t', 'echo:1.0', '#{pane_pid}').stdout.strip() == original
finally:
    for socket in root.glob('tmux-*/echo-*'):
        run('kill-server')
    try:
        os.close(fd)
    except OSError:
        pass
    try:
        os.waitpid(pid, 0)
    except ChildProcessError:
        pass
`, launcher], {
    cwd, env: { ...env, ECHO_TMUX_SOCKET: '', TMUX_TMPDIR: cwd }, encoding: 'utf8', timeout: 20000,
  });
  if (result.error?.code === 'ENOENT') return t.skip('python3 is unavailable.');
  assert.equal(result.status, 0, result.stderr || result.error);
});

test('native tabs mirror the same Echo draft and inherit its theme', t => {
  const { cwd, env, store, stub } = fixture(t);
  const audio = new Audio(store);
  store.set('voiceId', 'custom-voice');
  writeFileSync(audio.welcomePath({ id: store.get('voiceId'), model: store.get('voiceModel') }), 'cached greeting');
  if (spawnSync('tmux', ['-V']).error?.code === 'ENOENT') return t.skip('tmux is unavailable.');
  stub('ffplay', `require('node:fs').appendFileSync(process.env.ECHO_DATA_DIR + (process.argv.includes('lavfi') ? '/chimes' : '/greetings'), process.argv.at(-1) + '\\n');`);
  stub('codex', `
const fs = require('node:fs');
const id = process.argv[2] === 'resume' ? process.argv[3] : process.env.TEST_CODEX_SESSION;
process.title = 'codex';
const rollout = id && fs.openSync(process.env.ECHO_DATA_DIR + '/rollout-2026-11-24T10-00-00-' + id + '.jsonl', 'a');
console.log('Native Codex ready');
process.stdout.write('› ');
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  if (line === 'finish-turn' && rollout) {
    fs.writeSync(rollout, JSON.stringify({ timestamp: new Date().toISOString(), type: 'event_msg',
      payload: { type: 'task_complete', turn_id: 'test-turn', last_agent_message: 'Work complete' } }) + '\\n');
  }
  const begin = line.match(/ECHO_[a-f0-9]+_BEGIN/)?.[0];
  const end = line.match(/ECHO_[a-f0-9]+_END/)?.[0];
  if (line === 'show-approval') console.log('Would you like to run the following command?\\n  › 1. Yes, proceed\\n    2. No\\n  Press enter to confirm or esc to cancel');
  if (line === 'resolve-approval') console.log('\\x1b[2J\\x1b[H› \\n  ? for shortcuts');
  if (begin && end) console.log('• ' + begin + '\\nKeep the parser simple.\\n' + end);
});
`);
  stub('awf', `
const fs = require('node:fs');
const args = process.argv;
const request = JSON.parse(args[args.indexOf('--input') + 1].slice('context='.length));
const storage = args[args.indexOf('--storage') + 1];
fs.appendFileSync(process.env.ECHO_DATA_DIR + '/watch-requests', JSON.stringify(request) + '\\n');
fs.mkdirSync(storage + '/states');
fs.writeFileSync(storage + '/states/a.json', JSON.stringify({
  Status: 'completed', States: { reply: { JSON: { reply: 'Watch test reply' } } }
}));
console.log('Workflow ID: a');
`);
  const result = spawnSync('python3', ['-c', String.raw`
import fcntl, os, pathlib, pty, re, select, signal, struct, subprocess, sys, termios, time

master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 26, 150, 0, 0))
child = subprocess.Popen([sys.argv[1]], stdin=slave, stdout=slave, stderr=slave)
socket_dir = pathlib.Path(os.environ['TMUX_TMPDIR'])

def wait_for(check, description):
    deadline = time.monotonic() + 8
    while time.monotonic() < deadline:
        if select.select([master], [], [], .08)[0]:
            os.read(master, 65536)
        found = check()
        if found:
            return found
    raise AssertionError(description)

def tmux(socket, *args):
    return subprocess.run(['tmux', '-S', str(socket), *args], capture_output=True, text=True)

def command(*args):
    return tmux(workspace, *args).stdout.strip()

def capture(*args):
    return command('capture-pane', '-p', *args)

try:
    dock = wait_for(lambda: next(socket_dir.glob('tmux-*/*-dock'), None), 'Echo socket missing')
    workspace = dock.with_name(dock.name.removesuffix('-dock'))
    wait_for(lambda: 'Settings' in capture(), 'Echo view did not open')
    greetings = pathlib.Path(os.environ['ECHO_DATA_DIR']) / 'greetings'
    wait_for(lambda: greetings.exists() and 'welcome-' in greetings.read_text(), 'Startup greeting did not play')
    command('set-option', '-t', 'echo', '@echo_openrouter', 'OpenRouter test quota')
    assert 'OpenRouter test quota' not in command('display-message', '-p', '#{E:status-right}')
    os.write(master, b'/display-quotas\r')
    wait_for(lambda: 'OpenRouter test quota' in command('display-message', '-p', '#{E:status-right}'),
             'Enabling usage quotas did not show them in the tab bar')
    os.write(master, b'/display-quotas\r')
    wait_for(lambda: 'OpenRouter test quota' not in command('display-message', '-p', '#{E:status-right}'),
             'Disabling usage quotas did not hide them in the tab bar')

    os.write(master, b'/workspace\r')
    wait_for(lambda: 'Details' in capture() and 'Open a dedicated Echo conversation' in capture(),
             'Wide workspace did not show the detail panel')
    os.write(master, b'\x03')
    wait_for(lambda: 'Open a dedicated Echo conversation' not in capture(), 'Workspace stayed open')
    os.write(master, b'\x02t')
    panes = wait_for(lambda: command('list-panes', '-F', '#{pane_id} #{pane_start_command}')
                     if command('list-windows').count('2 panes') else None, 'Shell has no Echo panel')
    side = next(row.split()[0] for row in panes.splitlines() if dock.name in row)
    shell_window = command('display-message', '-p', '-t', side, '#{window_id}')
    panel_env = {**os.environ, 'ECHO_TMUX_SOCKET': workspace.name, 'ECHO_DOCK_SOCKET': dock.name}
    requests = [subprocess.Popen([sys.argv[1], '_dock-panel', shell_window], env=panel_env) for _ in range(4)]
    assert all(request.wait(timeout=5) == 0 for request in requests)
    assert len(command('list-panes', '-t', shell_window, '-F', '#{pane_id}').splitlines()) == 2

    command('select-pane', '-t', side)
    os.write(master, b'/theme raspberry\r')
    wait_for(lambda: 'bg=#d7006f' in command('show-options', '-gwv', 'window-active-style'),
             'Shell and Echo backgrounds did not update')
    wait_for(lambda: 'bg=#d7006f' in tmux(dock, 'show-options', '-gwv', 'window-style').stdout,
             'Echo dock background did not update')
    command('set-buffer', 'shared Echo draft')
    os.write(master, b'\x02]')
    wait_for(lambda: 'shared Echo draft' in capture('-t', side), 'Draft missing from Shell panel')
    command('set-environment', 'TEST_CODEX_SESSION', 'abababab-abab-abab-abab-abababababab')
    os.write(master, b'\x02C')
    wait_for(lambda: 'Codex*' in command('list-windows'), 'Codex tab did not open')
    wait_for(lambda: 'shared Echo draft' in capture('-t', 'echo:2.1'), 'Draft missing from Codex panel')
    assert 'Native Codex ready' in capture('-t', 'echo:2.0')
    wait_for(lambda: command('display-message', '-p', '-t', 'echo:2.1', '#{pane_width}') == '80',
             'Wide Codex dock is not 80 columns')
    command('send-keys', '-t', 'echo:2.0', 'show-approval', 'Enter')
    command('select-window', '-t', 'echo:1')
    wait_for(lambda: command('show-options', '-wqv', '-t', 'echo:2', '@echo_codex_waiting') == '1',
             'Inactive Codex tab was not marked for approval')
    marked_format = command('display-message', '-p', '-t', 'echo:2.0', '#{E:window-status-format}')
    assert 'bg=#ffd166' in marked_format and '! 2:Codex' in re.sub(r'#\[[^]]*\]', '', marked_format), marked_format
    command('send-keys', '-t', 'echo:2.0', 'resolve-approval', 'Enter')
    wait_for(lambda: not command('show-options', '-wqv', '-t', 'echo:2', '@echo_codex_waiting'),
             'Codex tab stayed marked after approval closed')
    command('send-keys', '-t', 'echo:2.0', 'finish-turn', 'Enter')
    chimes = pathlib.Path(os.environ['ECHO_DATA_DIR']) / 'chimes'
    wait_for(lambda: chimes.exists() and command('show-options', '-wqv', '-t', 'echo:2', '@echo_codex_unread') == '1',
             'Background Codex completion did not chime and mark the tab')
    completed_format = command('display-message', '-p', '-t', 'echo:2.0', '#{E:window-status-format}')
    assert '• 2:Codex' in re.sub(r'#\[[^]]*\]', '', completed_format), completed_format
    command('select-window', '-t', 'echo:2')
    wait_for(lambda: not command('show-options', '-wqv', '-t', 'echo:2', '@echo_codex_unread'),
             'Visiting Codex did not clear the completion mark')
    assert len(chimes.read_text().splitlines()) == 1

    command('select-window', '-t', 'echo:2')
    # Send the same SGR events as dragging the divider left in a terminal.
    border = int(command('display-message', '-p', '-t', 'echo:2.1', '#{pane_left}'))
    def mouse(button, col, end='M'):
        os.write(master, f'\x1b[<{button};{col};10{end}'.encode())
    mouse(0, border)
    mouse(32, border)
    mouse(32, border - 12)
    wait_for(lambda: command('display-message', '-p', '-t', 'echo:2.1', '#{pane_width}') == '92',
             'Dragging the divider did not resize the panel')
    mouse(0, border - 12, 'm')
    data = pathlib.Path(os.environ['ECHO_DATA_DIR'])
    preference = data / ('workspace-' + workspace.name.removeprefix('echo-') + '.dock-width')
    wait_for(lambda: preference.exists() and preference.read_text() == '92', 'Dragged width was not saved')
    command('select-window', '-t', 'echo:1')
    wait_for(lambda: command('display-message', '-p', '-t', side, '#{pane_width}') == '92',
             'The chosen width was not reused in the shell tab')
    command('select-window', '-t', 'echo:2')
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 22, 90, 0, 0))
    os.kill(int(command('list-clients', '-F', '#{client_pid}')), signal.SIGWINCH)
    wait_for(lambda: 'shared Echo draft' in capture('-t', 'echo:2.1'), 'Draft lost after resize')
    def dock_width():
        return tmux(dock, 'display-message', '-p', '#{window_width}').stdout.strip()
    def shown_width(target):
        return command('display-message', '-p', '-t', target, '#{pane_width}')

    wait_for(lambda: shown_width('echo:2.1') == '61', 'Codex dock width changed with the terminal size')
    command('resize-pane', '-t', side, '-x', '35')
    command('select-window', '-t', 'echo:1')
    wait_for(lambda: shown_width(side) == dock_width() == '61', 'Shell and Codex use different Echo widths')
    command('select-window', '-t', 'echo:0')
    wait_for(lambda: dock_width() == shown_width('echo:0.0') and int(dock_width() or 0) > int(shown_width('echo:2.1') or 0),
             'Echo stayed at dock width after switching to the full tab')
    wait_for(lambda: capture('-t', 'echo:0.0').split('\n', 1)[0].find('Settings') > 60,
             'Echo did not redraw the full-width header before input')
    command('select-window', '-t', 'echo:2')
    wait_for(lambda: dock_width() == shown_width('echo:2.1'),
             'Echo stayed at full width after returning to the dock')
    wait_for(lambda: 'Settings' in capture('-t', 'echo:2.1').split('\n', 1)[0],
             'Echo did not redraw the narrow header before input')
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 26, 150, 0, 0))
    os.kill(int(command('list-clients', '-F', '#{client_pid}')), signal.SIGWINCH)
    wait_for(lambda: shown_width('echo:2.1') == dock_width() == '92',
             'The preferred width did not return when more space became available')
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 22, 90, 0, 0))
    os.kill(int(command('list-clients', '-F', '#{client_pid}')), signal.SIGWINCH)
    wait_for(lambda: shown_width('echo:2.1') == dock_width() == '61',
             'Echo did not narrow again with the terminal')

    command('select-pane', '-t', 'echo:2.1')
    os.write(master, b'\x15/workspace\r')
    wait_for(lambda: 'Favorites' in capture('-t', 'echo:2.1'), 'Workspace did not open in the narrow dock')
    os.write(master, b'\x1b[A\r')
    wait_for(lambda: '[ Switch ]' in capture('-t', 'echo:2.1') and '[ Watch ]' in capture('-t', 'echo:2.1'),
             'Narrow workspace details: ' + dock_width() + '/' + shown_width('echo:2.1') + '\n' + capture('-t', 'echo:2.1'))
    os.write(master, b'w')
    wait_for(lambda: 'Ask Codex for a summary' in capture('-t', 'echo:2.1'), 'Watch summary menu missing')
    os.write(master, b'\r')
    wait_for(lambda: 'Paste request' in capture('-t', 'echo:2.1'), 'Watch paste button missing')
    os.write(master, b'\r')
    wait_for(lambda: command('display-message', '-p', '#{pane_index}') == '0', 'Watch did not focus Codex')
    assert 'Keep the parser simple' not in capture('-t', 'echo:2.0')
    os.write(master, b'\r')
    wait_for(lambda: 'Keep the parser simple' in capture('-t', 'echo:2.0'), 'Codex did not receive the request')
    command('select-pane', '-t', 'echo:2.1')
    wait_for(lambda: '[ Attach ]' in capture('-t', 'echo:2.1') and 'Keep the parser simple' in capture('-t', 'echo:2.1'),
             'Watch did not preview the Codex summary')
    os.write(master, b'e\x15Edited: keep the parser simple.\r')
    wait_for(lambda: '[ Attach ]' in capture('-t', 'echo:2.1') and 'Edited: keep' in capture('-t', 'echo:2.1'),
             'Watch did not preview the edited summary')
    os.write(master, b'\r')
    wait_for(lambda: 'Codex summary attached' in capture('-t', 'echo:2.1'), 'Watch did not attach the summary')
    requests = pathlib.Path(os.environ['ECHO_DATA_DIR']) / 'watch-requests'
    assert not requests.exists()
    os.write(master, b'What happened?\r')
    wait_for(lambda: 'Watch test reply' in capture('-t', 'echo:2.1'), 'Echo did not answer the Watch question')
    os.write(master, b'\x1b[17~')  # F6
    wait_for(lambda: 'Display' in capture('-t', 'echo:2.1'), 'Settings did not open')
    assert 'Watch test reply' not in capture('-t', 'echo:2.1')
    os.write(master, b'\x1b')
    wait_for(lambda: 'Watch test reply' in capture('-t', 'echo:2.1'), 'Transcript did not return after Settings')
    os.write(master, b'And now?\r')
    wait_for(lambda: requests.exists() and len(requests.read_text().splitlines()) == 2, 'Second turn did not run')
    import json
    first, second = map(json.loads, requests.read_text().splitlines())
    assert first['terminalCapture'] == 'Edited: keep the parser simple.'
    assert 'terminalCapture' not in second
    wait_for(lambda: 'Ready' in capture('-t', 'echo:2.1'), 'Echo stayed busy')
    native_pid = command('display-message', '-p', '-t', 'echo:2.0', '#{pane_pid}')
    echo_pid = tmux(dock, 'display-message', '-p', '#{pane_pid}').stdout.strip()
    command('copy-mode', '-t', side)
    command('copy-mode', '-t', 'echo:1.0')
    os.write(master, b'/reload\r')
    wait_for(lambda: tmux(dock, 'display-message', '-p', '#{pane_pid}').stdout.strip() not in ('', echo_pid),
             'Echo process did not reload')
    assert command('display-message', '-p', '-t', 'echo:2.0', '#{pane_pid}') == native_pid
    assert command('display-message', '-p', '-t', side, '#{pane_in_mode}') == '0'
    assert command('display-message', '-p', '-t', 'echo:1.0', '#{pane_in_mode}') == '1'
    command('send-keys', '-t', 'echo:1.0', '-X', 'cancel')
    wait_for(lambda: 'Settings' in capture('-t', 'echo:2.1'), 'Reloaded Echo did not draw')
    os.write(master, b'/workspace\r')
    wait_for(lambda: 'Favorites' in capture('-t', 'echo:2.1'), 'Workspace did not reopen')
    os.write(master, b'\x1b[A\r')
    wait_for(lambda: '[ Close tab ]' in capture('-t', 'echo:2.1'), 'Close tab action missing')
    active_format = command('show-options', '-gwv', 'window-status-current-format')
    assert '[#I:#W]' in active_format
    assert active_format == command('display-message', '-p', '-t', 'echo:2', '#{window-status-current-format}')
    def click_menu_item(label, shortcut=None):
        output = bytearray()
        deadline = time.monotonic() + 4
        while time.monotonic() < deadline:
            if select.select([master], [], [], .08)[0]:
                output.extend(os.read(master, 65536))
            positions = list(re.finditer(rb'\x1b\[(\d+);(\d+)H', output))
            for i, position in enumerate(positions):
                end = positions[i + 1].start() if i + 1 < len(positions) else len(output)
                line = re.sub(rb'\x1b(?:\[[0-?]*[ -/]*[@-~]|\([A-Z])', b'', output[position.end():end])
                # The menu border and leading space precede the label.
                if label in line:
                    if shortcut:
                        os.write(master, shortcut)
                        return
                    row, col = map(int, position.groups())
                    offset = len(line[:line.index(label)].decode('utf-8', errors='ignore'))
                    x = col + offset + 1
                    os.write(master, f'\x1b[<35;{x};{row}M\x1b[<0;{x};{row}M\x1b[<0;{x};{row}m'.encode())
                    return
        raise AssertionError(f'Could not locate menu item {label!r}: {bytes(output[-1600:])!r}')

    os.write(master, b'\x1b[<2;21;1M\x1b[<2;21;1m')
    click_menu_item(b'Tab outline    (c)')
    click_menu_item(b'Mint')
    wait_for(lambda: command('show-options', '-wqv', '-t', 'echo:2', '@echo_tab_outline') == '#88f4ce',
             'The right-click menu did not apply mint to the selected tab')
    outline = command('display-message', '-p', '-t', 'echo:2.0', '#{E:window-status-current-format}')
    assert 'fg=#88f4ce' in outline and outline.count('│') == 2, outline
    assert command('show-options', '-v', '-t', 'echo', 'status') == '3'
    upper = command('display-message', '-p', '-t', 'echo:2.0', command('show-options', '-gv', 'status-format[0]'))
    lower = command('display-message', '-p', '-t', 'echo:2.0', command('show-options', '-gv', 'status-format[2]'))
    assert '┌' + '─' * len(' ▸ [2:Codex] ') + '┐' in upper, upper
    assert '└' + '─' * len(' ▸ [2:Codex] ') + '┘' in lower, lower
    plain_outline = re.sub(r'#\[[^]]*\]', '', outline).strip()
    assert plain_outline == '│ ▸ [2:Codex] │', plain_outline
    command('select-pane', '-t', 'echo:2.1')
    os.write(master, b'p')  # Favorite from the tab details.
    wait_for(lambda: 'Optional Codex session UUID' in capture('-t', 'echo:2.1'), 'Favorite session prompt missing')
    command('set-option', '-wu', '-t', 'echo:2', '@echo_tab_outline')
    wait_for(lambda: command('show-options', '-v', '-t', 'echo', 'status') == 'on',
             'The tab bar did not return to one row after clearing the final outline')
    favorite_id = '12345678-1234-1234-1234-123456789abc'
    os.write(master, b'\x15' + favorite_id.encode() + b'\r')
    wait_for(lambda: 'Codex · /' in capture('-t', 'echo:2.1'), 'Session favorite was not saved')
    os.write(master, b'\x03')
    wait_for(lambda: 'Saved folders' in capture('-t', 'echo:2.1'), 'Favorites did not reopen')
    os.write(master, b'\x03')
    wait_for(lambda: 'Favorites' in capture('-t', 'echo:2.1'), 'Workspace did not reopen')
    os.write(master, b'\x1b[A\r')
    wait_for(lambda: '[ Close tab ]' in capture('-t', 'echo:2.1'), 'Close tab action missing')
    os.write(master, b'k')
    wait_for(lambda: 'Confirm close' in capture('-t', 'echo:2.1'), 'Missing close confirmation')
    assert 'Codex' in command('list-windows')
    os.write(master, b'\r')
    wait_for(lambda: 'Codex' not in command('list-windows'), 'Confirmed Codex tab did not close')
    command('select-window', '-t', 'echo:1')
    command('select-pane', '-t', 'echo:1.1')
    wait_for(lambda: 'Settings' in capture('-t', 'echo:1.1'), 'Echo not visible in Shell')
    os.write(master, b'\x1b[15~')  # F5
    wait_for(lambda: 'Favorites' in capture('-t', 'echo:1.1'), 'Session favorites menu missing')
    os.write(master, b'3')
    wait_for(lambda: 'Saved sessions' in capture('-t', 'echo:1.1'), 'Saved sessions action missing')
    os.write(master, b'\x1b[B\x1b[B\r')
    wait_for(lambda: 'Codex · /' in capture('-t', 'echo:1.1'), 'Saved Codex session missing')
    os.write(master, b'\r')
    wait_for(lambda: 'Open session' in capture('-t', 'echo:1.1'), 'Open action missing')
    os.write(master, b'\r')
    wait_for(lambda: 'resume ' + favorite_id in command('list-panes', '-s', '-t', 'echo:', '-F', '#{pane_start_command}'),
             'Favorite did not invoke Codex resume with the saved UUID')
    assert len(greetings.read_text().splitlines()) == 1
    wait_for(lambda: len(command('list-panes', '-F', '#{pane_id}').splitlines()) == 2,
             'Restored Codex dock did not finish attaching')
    original_panes = command('list-panes', '-s', '-t', 'echo:', '-F', '#{pane_id} #{pane_pid}')
    active = command('display-message', '-p', '#{window_index}')
    target = f'echo:{active}.1'
    command('select-pane', '-t', target)
    os.write(master, b'/copy\r')
    wait_for(lambda: command('show-buffer') == 'Watch test reply', 'Echo reply did not reach the tmux buffer')
    left = int(command('display-message', '-p', '-t', target, '#{pane_left}'))
    top = int(command('display-message', '-p', '-t', target, '#{pane_top}'))
    lines = capture('-t', target).splitlines()
    row = next(index for index, line in enumerate(lines) if 'Watch test reply' in line)
    x = left + lines[row].index('Watch test reply') + 1
    y = top + row + 2
    os.write(master, f'\x1b[<0;{x};{y}M\x1b[<32;{x + 4};{y}M\x1b[<0;{x + 4};{y}m'.encode())
    wait_for(lambda: command('show-buffer') == 'Watch', 'Mouse drag did not copy only the selected Echo text')
    os.write(master, b'\x1b[15~3')
    wait_for(lambda: 'Saved workspaces' in capture('-t', target), 'Favorites does not list saved workspaces')
    os.write(master, b'\x1b[A\r')
    wait_for(lambda: 'Save current workspace' in capture('-t', target), 'Save workspace action missing')
    os.write(master, b'\rEcho work\r')
    wait_for(lambda: 'Echo work' in capture('-t', target), 'Workspace was not saved')
    os.write(master, b'\x1b[B\r')
    wait_for(lambda: 'Open whole workspace' in capture('-t', target), 'Workspace group actions missing')
    os.write(master, b'\r')
    wait_for(lambda: 'Saved sessions opened.' in capture('-t', target), 'Workspace group did not open')
    assert command('list-panes', '-s', '-t', 'echo:', '-F', '#{pane_id} #{pane_pid}') == original_panes
    command('select-pane', '-t', target)
    os.write(master, b'\x1b[15~7')
    wait_for(lambda: 'End-of-day recap · ' in capture('-t', target), 'Daily recap was not saved in chat')
    import sqlite3
    with sqlite3.connect(pathlib.Path(os.environ['ECHO_DATA_DIR']) / 'echo.sqlite') as database:
        row = database.execute("SELECT value FROM settings WHERE key LIKE 'lastDailyRecap:%'").fetchone()
        assert row and 'Keep the parser simple.' in row[0], row
    os.write(master, b'\x1b[15~')  # F5 opens Workspace
    wait_for(lambda: 'Leave Echo' in capture('-t', target), 'Leave Echo action missing')
    left = int(command('display-message', '-p', '-t', target, '#{pane_left}'))
    os.write(master, f'\x1b[<0;{left + 5};8M\x1b[<0;{left + 5};8m'.encode())
    wait_for(lambda: child.poll() is not None, 'Leave Echo did not detach')
    assert child.wait(timeout=5) == 0
    assert tmux(dock, 'has-session').returncode == 0
    child = subprocess.Popen([sys.argv[1]], stdin=slave, stdout=slave, stderr=slave)
    wait_for(lambda: command('list-clients', '-F', '#{client_session}') == 'echo', 'Echo did not reattach')
    reopened_panes = command('list-panes', '-s', '-t', 'echo:', '-F', '#{pane_id} #{pane_pid}')
    assert reopened_panes == original_panes, (original_panes, reopened_panes)
    new_id = '87654321-1234-1234-1234-123456789abc'
    command('set-environment', 'TEST_CODEX_SESSION', new_id)
    outlined = command('new-window', '-P', '-F', '#{window_id}', '-n', 'Second Codex', '-c', os.getcwd(), 'codex')
    command('set-option', '-w', '-t', outlined, '@echo_tab_outline', '#c3a6ff')
    snapshot = next(pathlib.Path(os.environ['ECHO_DATA_DIR']).glob('workspace-*.json'))
    wait_for(lambda: new_id in snapshot.read_text() and favorite_id in snapshot.read_text() and '#c3a6ff' in snapshot.read_text(),
             'Workspace did not record both conversation IDs')
    os.write(master, b'\x02X')
    prompt = bytearray()
    def stop_prompt():
        if select.select([master], [], [], .08)[0]:
            prompt.extend(os.read(master, 65536))
        return b'Close Echo and all running tabs?' in prompt
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline and not stop_prompt():
        pass
    assert b'Close Echo and all running tabs?' in prompt
    os.write(master, b'y')
    wait_for(lambda: tmux(workspace, 'has-session').returncode != 0, 'Workspace stayed alive after stopping')
    assert child.wait(timeout=5) == 0
    wait_for(lambda: tmux(dock, 'has-session').returncode != 0, 'Echo dock stayed alive after stopping')
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 26, 150, 0, 0))
    child = subprocess.Popen([sys.argv[1], 'shell', os.getcwd()], stdin=slave, stdout=slave, stderr=slave)
    def resumed():
        panes = command('list-panes', '-s', '-t', 'echo:', '-F', '#{window_name} #{pane_start_command}')
        return ('Codex env -u ECHO_CHAT_API_KEY codex resume ' + favorite_id in panes
                and 'Second Codex env -u ECHO_CHAT_API_KEY codex resume ' + new_id in panes)
    wait_for(resumed, 'Fresh workspace did not resume both exact conversations')
    assert 'Second Codex #c3a6ff' in command('list-windows', '-F', '#{window_name} #{@echo_tab_outline}')
    wait_for(lambda: any(row.startswith('92 ') and dock.name in row and 'ECHO_DOCK_VIEW=1' in row
                         for row in command('list-panes', '-F', '#{pane_width} #{pane_start_command}').splitlines()),
             'Fresh workspace did not restore the preferred width')

    wait_for(lambda: command('list-windows', '-F', '#{window_name}').splitlines()
             == ['Echo', 'Shell', 'Codex', 'Second Codex', 'Shell'],
             'Explicit shell launch did not preserve the saved workspace')
    command('select-window', '-t', 'echo:0')
    command('select-pane', '-t', 'echo:0.0')
    wait_for(lambda: 'Settings' in capture('-t', 'echo:0.0'), 'Restored Echo chat did not open')
    os.write(master, b'/clear\r')
    wait_for(lambda: 'End-of-day recap · ' not in capture('-t', 'echo:0.0'), 'Recap still on screen after clearing')
    os.write(master, b'/last-recap\r')
    wait_for(lambda: 'Keep the parser simple.' in capture('-t', 'echo:0.0'), 'Last recap missing after reopening')
finally:
    for socket_file in socket_dir.glob('tmux-*/echo-*'):
        tmux(socket_file, 'kill-server')
    if child.poll() is None:
        child.terminate()
        child.wait(timeout=5)
    os.close(slave)
    os.close(master)
`, launcher], {
    cwd, encoding: 'utf8', timeout: 50000,
    env: { ...env, ECHO_TMUX_SOCKET: '', TMUX_TMPDIR: cwd, ECHO_CHAT_PROVIDER: 'openai-compatible',
      ECHO_CHAT_BASE_URL: 'http://127.0.0.1:31337', ECHO_CHAT_MODEL: 'mock', ELEVENLABS_API_KEY: '', ELEVENLABS_VOICE_ID: '' },
  });
  if (result.error?.code === 'ENOENT') return t.skip('python3 is unavailable.');
  assert.equal(result.status, 0, result.stderr || result.error);
});
