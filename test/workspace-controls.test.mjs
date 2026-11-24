import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Audio } from '../src/audio.mjs';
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
    ...process.env, TERM: 'xterm-256color', TMUX: '', ECHO_TMUX_SOCKET: 'test-workspace',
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
    expect(b'Workspace', b'Profile: Default')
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

test('native tabs mirror the same Echo draft and inherit its theme', t => {
  const { cwd, env, store, stub } = fixture(t);
  const audio = new Audio(store);
  store.set('voiceId', 'custom-voice');
  writeFileSync(audio.welcomePath({ id: store.get('voiceId'), model: store.get('voiceModel') }), 'cached greeting');
  if (spawnSync('tmux', ['-V']).error?.code === 'ENOENT') return t.skip('tmux is unavailable.');
  stub('ffplay', `require('node:fs').appendFileSync(process.env.ECHO_DATA_DIR + '/greetings', process.argv.at(-1) + '\\n');`);
  stub('codex', `
const fs = require('node:fs');
const id = process.argv[2] === 'resume' ? process.argv[3] : process.env.TEST_CODEX_SESSION;
if (id) fs.openSync(process.env.ECHO_DATA_DIR + '/rollout-2026-11-24T10-00-00-' + id + '.jsonl', 'a');
console.log('Native Codex ready');
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const begin = line.match(/ECHO_[a-f0-9]+_BEGIN/)?.[0];
  const end = line.match(/ECHO_[a-f0-9]+_END/)?.[0];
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
import fcntl, os, pathlib, pty, select, struct, subprocess, sys, termios, time

master, slave = pty.openpty()
fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 26, 120, 0, 0))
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
    os.write(master, b'/workspace\r')
    wait_for(lambda: 'Details' in capture() and 'Open a dedicated Echo conversation' in capture(),
             'Wide workspace did not show the detail panel')
    os.write(master, b'\x03')
    wait_for(lambda: 'Open a dedicated Echo conversation' not in capture(), 'Workspace stayed open')
    os.write(master, b'\x02t')
    panes = wait_for(lambda: command('list-panes', '-F', '#{pane_id} #{pane_start_command}')
                     if command('list-windows').count('2 panes') else None, 'Shell has no Echo panel')
    side = next(row.split()[0] for row in panes.splitlines() if dock.name in row)
    command('select-pane', '-t', side)
    os.write(master, b'/theme raspberry\r')
    wait_for(lambda: 'bg=#d7006f' in command('show-options', '-gwv', 'window-active-style'),
             'Shell and Echo backgrounds did not update')
    wait_for(lambda: 'bg=#d7006f' in tmux(dock, 'show-options', '-gwv', 'window-style').stdout,
             'Echo dock background did not update')
    command('set-buffer', 'shared Echo draft')
    os.write(master, b'\x02]')
    wait_for(lambda: 'shared Echo draft' in capture('-t', side), 'Draft missing from Shell panel')
    os.write(master, b'\x02C')
    wait_for(lambda: 'Codex*' in command('list-windows'), 'Codex tab did not open')
    wait_for(lambda: 'shared Echo draft' in capture('-t', 'echo:2.1'), 'Draft missing from Codex panel')
    assert 'Native Codex ready' in capture('-t', 'echo:2.0')
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 22, 90, 0, 0))
    wait_for(lambda: 'shared Echo draft' in capture('-t', 'echo:2.1'), 'Draft lost after resize')
    def dock_width():
        return tmux(dock, 'display-message', '-p', '#{window_width}').stdout.strip()
    def shown_width(target):
        return command('display-message', '-p', '-t', target, '#{pane_width}')

    wait_for(lambda: shown_width('echo:2.1') == '50', 'Codex dock width changed with the terminal size')
    command('resize-pane', '-t', side, '-x', '35')
    command('select-window', '-t', 'echo:1')
    wait_for(lambda: shown_width(side) == dock_width() == '50', 'Shell and Codex use different Echo widths')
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
    os.write(master, b'And now?\r')
    wait_for(lambda: requests.exists() and len(requests.read_text().splitlines()) == 2, 'Second turn did not run')
    import json
    first, second = map(json.loads, requests.read_text().splitlines())
    assert first['terminalCapture'] == 'Edited: keep the parser simple.'
    assert 'terminalCapture' not in second
    wait_for(lambda: 'Ready' in capture('-t', 'echo:2.1'), 'Echo stayed busy')
    native_pid = command('display-message', '-p', '-t', 'echo:2.0', '#{pane_pid}')
    echo_pid = tmux(dock, 'display-message', '-p', '#{pane_pid}').stdout.strip()
    os.write(master, b'/reload\r')
    wait_for(lambda: tmux(dock, 'display-message', '-p', '#{pane_pid}').stdout.strip() not in ('', echo_pid),
             'Echo process did not reload')
    assert command('display-message', '-p', '-t', 'echo:2.0', '#{pane_pid}') == native_pid
    wait_for(lambda: 'Settings' in capture('-t', 'echo:2.1'), 'Reloaded Echo did not draw')
    os.write(master, b'/workspace\r')
    wait_for(lambda: 'Favorites' in capture('-t', 'echo:2.1'), 'Workspace did not reopen')
    os.write(master, b'\x1b[A\r')
    wait_for(lambda: '[ Close tab ]' in capture('-t', 'echo:2.1'), 'Close tab action missing')
    active_format = command('show-options', '-gwv', 'window-status-current-format')
    assert '[#I:#W]' in active_format
    assert active_format == command('display-message', '-p', '-t', 'echo:2', '#{window-status-current-format}')
    os.write(master, b'\x1b[<2;21;1M\x1b[<2;21;1m')
    time.sleep(.2)
    os.write(master, b's')
    wait_for(lambda: 'Optional Codex session UUID' in capture('-t', 'echo:2.1'), 'Favorite session prompt missing')
    favorite_id = '12345678-1234-1234-1234-123456789abc'
    os.write(master, favorite_id.encode() + b'\r')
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
    command('new-window', '-n', 'Second Codex', '-c', os.getcwd(), 'codex')
    snapshot = next(pathlib.Path(os.environ['ECHO_DATA_DIR']).glob('workspace-*.json'))
    wait_for(lambda: new_id in snapshot.read_text() and favorite_id in snapshot.read_text(),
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
    child = subprocess.Popen([sys.argv[1]], stdin=slave, stdout=slave, stderr=slave)
    def resumed():
        panes = command('list-panes', '-s', '-t', 'echo:', '-F', '#{window_name} #{pane_start_command}')
        return ('Codex env -u ECHO_CHAT_API_KEY codex resume ' + favorite_id in panes
                and 'Second Codex env -u ECHO_CHAT_API_KEY codex resume ' + new_id in panes)
    wait_for(resumed, 'Fresh workspace did not resume both exact conversations')
    windows = command('list-windows', '-F', '#{window_name}').splitlines()
    assert windows == ['Echo', 'Shell', 'Codex', 'Second Codex'], windows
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
