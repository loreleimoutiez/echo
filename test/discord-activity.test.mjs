import assert from 'node:assert/strict';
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
  const id = '123456789012345678';
  const client = createDiscordActivity({ applicationId: id, mode: () => 'lofi', visible: () => visible,
    sockets: () => [file], interval: 20 });
  t.after(() => client.close());

  const deadline = Date.now() + 1200;
  while (activity.length === 0 && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.deepEqual(handshake, [{ v: 1, client_id: id }]);
  assert.deepEqual(activity, [{ details: 'Travaille avec Echo', state: 'Écoute du lo-fi en travaillant', instance: false }]);
  visible = false;
  client.refresh();
  await disconnectedPromise;
  assert.deepEqual(activity.at(-1), null);
});
