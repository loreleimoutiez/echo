import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createDiscordActivity } from '../src/discord-activity.mjs';

test('Discord activity sends only selected text and clears it when Echo detaches', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'echo-discord-'));
  const file = path.join(directory, 'discord-ipc-0');
  const activity = [];
  const handshake = [];
  let disconnected;
  const disconnectedPromise = new Promise(resolve => { disconnected = resolve; });
  let socket;
  const server = createServer(connection => {
    socket = connection;
    let data = Buffer.alloc(0);
    connection.on('end', disconnected);
    connection.on('data', chunk => {
      data = Buffer.concat([data, chunk]);
      while (data.length >= 8 && data.length >= 8 + data.readUInt32LE(4)) {
        const opcode = data.readUInt32LE();
        const offset = 8 + data.readUInt32LE(4);
        const message = JSON.parse(data.subarray(8, offset));
        data = data.subarray(offset);
        if (opcode === 0) {
          handshake.push(message);
          const payload = Buffer.from(JSON.stringify({ evt: 'READY' }));
          const header = Buffer.alloc(8);
          header.writeUInt32LE(1);
          header.writeUInt32LE(payload.length, 4);
          connection.write(Buffer.concat([header, payload]));
        } else {
          activity.push(message.args.activity);
        }
      }
    });
  });
  server.listen(file);
  await once(server, 'listening');
  t.after(() => {
    socket?.destroy();
    server.close();
    rmSync(directory, { recursive: true, force: true });
  });
  let visible = true;
  let shareIssues = false;
  let issueReads = 0;
  const id = '123456789012345678';
  const client = createDiscordActivity({ applicationId: id, mode: () => 'lofi', visible: () => visible,
    sockets: () => [file], interval: 20, startBridge: () => assert.fail('IPC is already available'),
    shareIssues: () => shareIssues, loadIssues: async () => {
      issueReads++;
      return [123, 123, 456, 'private/repo#789', -1];
    } });
  t.after(() => client.close());

  const deadline = Date.now() + 1200;
  while (activity.length === 0 && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.deepEqual(handshake, [{ v: 1, client_id: id }]);
  assert.deepEqual(activity, [{ details: 'Travaille', state: 'Écoute du lo-fi en travaillant', instance: false }]);
  assert.equal(issueReads, 0);
  shareIssues = true;
  client.refresh();
  while (activity.length < 2 && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(issueReads, 1);
  assert.equal(activity.at(-1).details, 'Travaille · #123 #456');
  shareIssues = false;
  client.refresh();
  while (activity.length < 3 && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.equal(activity.at(-1).details, 'Travaille');
  visible = false;
  client.refresh();
  await disconnectedPromise;
  assert.deepEqual(activity.at(-1), null);
});


test('Discord reuses its bridge after a work pause and shuts it down when disabled', async t => {
  let mode = 'off';
  let enabled = true;
  const children = [];
  const client = createDiscordActivity({
    applicationId: '123456789012345678',
    mode: () => mode,
    visible: () => true,
    sockets: () => [],
    keepBridge: () => enabled,
    startBridge: () => {
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
        detached: true,
        stdio: 'ignore',
      });
      children.push(child);
      return child;
    },
  });
  t.after(() => client.close());
  assert.equal(children.length, 0);

  mode = 'work';
  client.refresh();
  client.refresh();
  assert.equal(children.length, 1);
  mode = 'off';
  client.refresh();
  mode = 'work';
  client.refresh();
  assert.equal(children.length, 1);
  assert.equal(children[0].killed, false);

  const stopped = once(children[0], 'exit');
  enabled = false;
  mode = 'off';
  client.refresh();
  assert.deepEqual(await stopped, [null, 'SIGTERM']);

  mode = 'work';
  client.refresh();
  assert.equal(children.length, 2);
  const closed = once(children[1], 'exit');
  client.close();
  assert.deepEqual(await closed, [null, 'SIGTERM']);
});

test('Discord falls back to its own bridge after a stale IPC socket refuses a connection', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'echo-discord-stale-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, 'discord-ipc-0');
  const staleServer = spawn(process.execPath, ['-e',
    'require("node:net").createServer().listen(process.argv[1], () => console.log("ready"))', file]);
  try {
    await once(staleServer.stdout, 'data');
  } finally {
    const stopped = once(staleServer, 'exit');
    staleServer.kill('SIGKILL');
    await stopped;
  }

  let start;
  const started = new Promise(resolve => { start = resolve; });
  const client = createDiscordActivity({
    applicationId: '123456789012345678',
    mode: () => 'work',
    visible: () => true,
    sockets: () => [file],
    interval: 20,
    startBridge: () => {
      const bridge = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
        detached: true,
        stdio: 'ignore',
      });
      start(bridge);
      return bridge;
    },
  });
  t.after(() => client.close());
  const timeout = setTimeout(() => start(null), 1500);
  const bridge = await started;
  clearTimeout(timeout);
  assert.ok(bridge);
  const stopped = once(bridge, 'exit');
  client.close();
  assert.deepEqual(await stopped, [null, 'SIGTERM']);
});
