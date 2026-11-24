import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';
import { createConnection } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

export const validDiscordId = id => /^\d{17,22}$/.test(id ?? '');

function socketPaths() {
  const roots = [...new Set([process.env.XDG_RUNTIME_DIR, tmpdir()].filter(Boolean))];
  return roots.flatMap(root => [root, path.join(root, 'app/com.discordapp.Discord')])
    .flatMap(root => Array.from({ length: 10 }, (_, index) => path.join(root, `discord-ipc-${index}`)));
}

function frame(opcode, payload) {
  const body = Buffer.from(JSON.stringify(payload));
  const header = Buffer.alloc(8);
  header.writeUInt32LE(opcode);
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

export function createDiscordActivity({ applicationId, mode, visible, sockets = socketPaths, interval = 2000 }) {
  if (!validDiscordId(applicationId)) return;
  let client;
  let ready = false;
  let published;
  let nextSocket = 0;

  function activity(value) {
    return frame(1, {
      cmd: 'SET_ACTIVITY',
      nonce: randomUUID(),
      args: {
        pid: process.pid,
        activity: value ? {
          details: 'Travaille avec Echo',
          ...(value === 'lofi' ? { state: 'Écoute du lo-fi en travaillant' } : {}),
          instance: false,
        } : null,
      },
    });
  }

  function stop() {
    if (!client) return;
    const connection = client;
    client = undefined;
    if (ready && published) {
      connection.end(activity());
      connection.setTimeout(500, () => connection.destroy());
    } else {
      connection.destroy();
    }
    ready = false;
    published = undefined;
  }

  function connect() {
    const candidates = sockets().filter(file => {
      try { return statSync(file).isSocket(); } catch { return false; }
    });
    if (!candidates.length) return;
    const connection = createConnection(candidates[nextSocket++ % candidates.length]);
    client = connection;
    let data = Buffer.alloc(0);
    connection.on('error', () => connection.destroy());
    connection.on('close', () => { if (client === connection) stop(); });
    connection.setTimeout(2500, () => connection.destroy());
    connection.once('connect', () => connection.write(frame(0, { v: 1, client_id: applicationId })));
    connection.on('data', incoming => {
      if (client !== connection) return;
      data = Buffer.concat([data, incoming]);
      while (data.length >= 8) {
        const opcode = data.readUInt32LE();
        const size = data.readUInt32LE(4);
        if (size > 512 * 1024 || opcode === 2) return connection.destroy();
        if (data.length < 8 + size) return;
        const buffer = data.subarray(8, 8 + size);
        data = data.subarray(8 + size);
        try {
          const message = JSON.parse(buffer);
          if (opcode === 3) connection.write(frame(4, message));
          if (message.evt === 'READY') {
            ready = true;
            connection.setTimeout(0);
            refresh();
          }
        } catch {
          return connection.destroy();
        }
      }
    });
  }

  function refresh() {
    const selected = mode();
    if (!['work', 'lofi'].includes(selected) || !visible()) return stop();
    if (!client) return connect();
    if (ready && selected !== published) {
      client.write(activity(selected));
      published = selected;
    }
  }

  refresh();
  const timer = setInterval(refresh, interval).unref();
  return { refresh, close() { clearInterval(timer); stop(); } };
}
