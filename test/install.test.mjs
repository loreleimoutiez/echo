import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync,
  symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

function fixture(t) {
  const directory = mkdtempSync(join(tmpdir(), 'echo install '));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const root = join(directory, 'source checkout');
  const home = join(directory, 'user home');
  const cwd = join(directory, 'active project');
  const nodeDir = join(home, '.nvm/versions/node/v22.13.0/bin');
  const tools = join(directory, 'extra tools');
  const data = join(home, 'desktop data');
  const command = join(home, '.local/bin/echo-tui');
  const log = join(directory, 'npm log');
  for (const folder of [root, cwd, nodeDir, tools]) mkdirSync(folder, { recursive: true });
  for (const name of ['install.sh', 'start.sh', 'package-lock.json', 'bin', 'assets', 'src/workspace.mjs', 'src/dock-conversations.mjs', 'src/workspace-controls.mjs', 'src/workspace-restore.mjs', 'src/theme.mjs', 'workspace.tmux.conf']) {
    cpSync(new URL('../' + name, import.meta.url), join(root, name), { recursive: true });
  }
  mkdirSync(join(root, 'node_modules'), { recursive: true });
  symlinkSync(new URL('../node_modules/blessed', import.meta.url), join(root, 'node_modules/blessed'));
  function mock(folder, name, body) {
    writeFileSync(join(folder, name), '#!/bin/bash\nset -eu\n' + body, { mode: 0o755 });
  }
  mock(nodeDir, 'node', `
if [[ "$*" == --version ]]; then
  printf '%s\\n' "\${MOCK_NODE_VERSION:-v22.13.0}"
else
  exec "$REAL_NODE" "$@"
fi`);
  mock(nodeDir, 'npm', `
[[ "$*" == ci ]]
[[ "$(command -v node)" == "$EXPECTED_NODE" ]]
printf '%s\\n' "$PWD" >> "$NPM_LOG"
exit "\${MOCK_NPM_STATUS:-0}"`);
  mock(tools, 'tmux', `
if [[ "$*" == -V ]]; then
  printf '%s\\n' "\${MOCK_TMUX_VERSION:-tmux 3.4a}"
else
  printf '%s\\n' "$PWD" "$(command -v awf)" "$(command -v codex)" "$@"
fi`);
  mock(tools, 'awf', 'exit 0');
  mock(tools, 'codex', 'exit 0');
  const env = {
    HOME: home,
    PATH: '/usr/bin:/bin',
    REAL_NODE: process.execPath,
    EXPECTED_NODE: join(nodeDir, 'node'),
    NPM_LOG: log,
  };
  return {
    root, home, cwd, tools, data, command, log,
    desktop: join(data, 'applications/echo.desktop'),
    start(overrides) {
      return spawnSync(join(root, 'start.sh'), ['--help'], {
        cwd, env: { ...env, PATH: `${tools}:${env.PATH}`, ...overrides }, encoding: 'utf8',
      });
    },
    install(overrides, args = [], interactive = false) {
      const script = join(root, 'install.sh');
      return spawnSync(interactive ? 'python3' : script, interactive ? ['-c', String.raw`
import os, pty, subprocess, sys
master, slave = pty.openpty()
child = subprocess.Popen(sys.argv[1:], stdin=slave)
os.write(master, b"y\n")
try:
    sys.exit(child.wait(timeout=10))
finally:
    os.close(slave)
    os.close(master)
`, script, ...args] : args, {
        cwd,
        env: { ...env, PATH: `${nodeDir}:${tools}:${env.PATH}`, XDG_DATA_HOME: data, ...overrides },
        encoding: 'utf8',
      });
    },
    launch(directory, ...args) {
      return spawnSync(command, args, { cwd: directory, env, encoding: 'utf8' });
    },
  };
}

test('the desktop launcher finds nvm Node when the system Node is too old', t => {
  const f = fixture(t);
  writeFileSync(join(f.tools, 'node'), '#!/bin/sh\n[ "$1" = --version ] || exit 9\nprintf "v18.19.1\\n"\n', { mode: 0o755 });
  const launched = f.start();
  assert.equal(launched.status, 0, launched.stderr);
  assert.match(launched.stdout, /Usage: echo-tui/);

  const unavailable = f.start({ NVM_DIR: join(f.home, 'missing') });
  assert.equal(unavailable.status, 1);
  assert.match(unavailable.stderr, /Echo requires Node\.js 22\.13 or newer/);
});

test('installs and safely reruns with spaces and a minimal desktop PATH', t => {
  const f = fixture(t);
  for (let run = 0; run < 2; run++) {
    const result = f.install();
    assert.equal(result.status, 0, result.stderr);
  }
  assert.equal(readFileSync(f.log, 'utf8'), `${f.root}\n${f.root}\n`);
  const launcher = readFileSync(f.desktop, 'utf8');
  assert.match(launcher, /^Name=Echo$/m);
  assert.match(launcher, /^Terminal=true$/m);
  assert.ok(launcher.includes(`\nExec="${f.command}"\n`));
  assert.ok(launcher.includes(`\nIcon=${join(f.root, 'assets/echo.svg').replaceAll(' ', '\\s')}\n`));
  assert.ok(launcher.includes(`\nPath=${f.home.replaceAll(' ', '\\s')}\n`));

  for (const directory of [f.cwd, f.home]) {
    const result = f.launch(directory);
    assert.equal(result.status, 0, result.stderr);
    const args = result.stdout.trimEnd().split('\n');
    assert.deepEqual(args.slice(0, 3), [directory, join(f.tools, 'awf'), join(f.tools, 'codex')]);
    assert.equal(args[args.indexOf('-c') + 1], directory);
    assert.deepEqual(args.slice(args.indexOf(';') - 2, args.indexOf(';')), ['echo-tui', '_chat']);
  }
});

test('upgrades a relative symlink to the current checkout and defaults XDG data to the home directory', t => {
  const f = fixture(t);
  mkdirSync(join(f.home, '.local/bin'), { recursive: true });
  symlinkSync('../../../source checkout/bin/echo-tui', f.command);
  const result = f.install({ XDG_DATA_HOME: '' });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(lstatSync(f.command).isSymbolicLink(), false);
  assert.ok(existsSync(join(f.home, '.local/share/applications/echo.desktop')));
});

test('preserves unrelated commands, dangling symlinks, and launchers', t => {
  const f = fixture(t);
  mkdirSync(join(f.home, '.local/bin'), { recursive: true });
  writeFileSync(f.command, 'unrelated command');
  let result = f.install();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Refusing to overwrite.*echo-tui/);
  assert.equal(readFileSync(f.command, 'utf8'), 'unrelated command');

  rmSync(f.command);
  symlinkSync('missing-command', f.command);
  result = f.install();
  assert.equal(result.status, 1);
  assert.equal(lstatSync(f.command).isSymbolicLink(), true);

  rmSync(f.command);
  mkdirSync(join(f.data, 'applications'), { recursive: true });
  writeFileSync(f.desktop, '[Desktop Entry]\nName=Another Echo\n');
  result = f.install();
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Refusing to overwrite.*echo\.desktop/);
  assert.equal(readFileSync(f.desktop, 'utf8'), '[Desktop Entry]\nName=Another Echo\n');
  assert.equal(existsSync(f.command), false);
  assert.equal(existsSync(f.log), false);
});

test('reports old prerequisites and a missing AWF before running npm', t => {
  const f = fixture(t);
  for (const [env, message] of [
    [{ MOCK_NODE_VERSION: 'v22.12.9' }, /Node\.js 22\.13 or newer/],
    [{ MOCK_TMUX_VERSION: 'tmux 3.3a' }, /tmux 3\.4 or newer/],
  ]) {
    const result = f.install(env);
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  }
  // Restrict PATH so an AWF installation on the host cannot satisfy this check.
  rmSync(join(f.tools, 'awf'));
  const restricted = join(f.tools, 'system');
  mkdirSync(restricted);
  for (const name of ['bash', 'dirname', 'readlink', 'realpath']) {
    const result = spawnSync('/bin/bash', ['-c', 'type -P -- "$1"', 'bash', name], { encoding: 'utf8' });
    assert.equal(result.status, 0);
    symlinkSync(result.stdout.trim(), join(restricted, name));
  }
  const result = f.install({ PATH: [join(f.home, '.nvm/versions/node/v22.13.0/bin'), f.tools, restricted].join(':') });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /AWF is required/);
  assert.equal(existsSync(f.log), false);
  assert.equal(existsSync(f.command), false);
  assert.equal(existsSync(f.desktop), false);
});

test('leaves both launch entries absent when npm ci fails', t => {
  const f = fixture(t);
  const result = f.install({ MOCK_NPM_STATUS: '42' });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /npm ci failed/);
  assert.equal(existsSync(f.command), false);
  assert.equal(existsSync(f.desktop), false);
});

test('upgrades the earlier manual Echo desktop launcher from the same checkout', t => {
  const f = fixture(t);
  mkdirSync(join(f.data, 'applications'), { recursive: true });
  writeFileSync(f.desktop, [
    '[Desktop Entry]', 'Version=1.0', 'Type=Application', 'Name=Echo',
    'Comment=Terminal workspace and AI working partner',
    `Exec=${f.root}/start.sh`, `Path=${f.root}`, 'Icon=utilities-terminal',
    'Terminal=true', 'Categories=Utility;', 'StartupNotify=false', '',
  ].join('\n'));
  const result = f.install();
  assert.equal(result.status, 0, result.stderr);
  assert.match(readFileSync(f.desktop, 'utf8'), /assets\/echo\.svg/);
});

test('offers a desktop shortcut on first interactive install and supports an explicit option', t => {
  const f = fixture(t);
  const desktopFolder = join(f.home, 'Bureau personnel');
  const shortcut = join(desktopFolder, 'echo.desktop');
  mkdirSync(desktopFolder);
  writeFileSync(join(f.tools, 'xdg-user-dir'), '#!/bin/sh\nprintf "%s\\n" "$TEST_DESKTOP"\n', { mode: 0o755 });
  const env = { TEST_DESKTOP: desktopFolder };

  const result = f.install(env, [], true);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Add an Echo shortcut to your desktop/);
  assert.equal(readFileSync(shortcut, 'utf8'), readFileSync(f.desktop, 'utf8'));
  assert.ok(lstatSync(shortcut).mode & 0o100);

  rmSync(shortcut);
  assert.equal(f.install(env).status, 0);
  assert.equal(existsSync(shortcut), false);
  assert.equal(f.install(env, ['--desktop']).status, 0);
  assert.equal(readFileSync(shortcut, 'utf8'), readFileSync(f.desktop, 'utf8'));

  writeFileSync(shortcut, 'another shortcut');
  const conflict = f.install(env, ['--desktop']);
  assert.equal(conflict.status, 0);
  assert.match(conflict.stderr, /Refusing to overwrite/);
  assert.equal(readFileSync(shortcut, 'utf8'), 'another shortcut');
});
