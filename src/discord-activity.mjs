import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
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

const bridgePreload = fileURLToPath(new URL('./discord-bridge-local.cjs', import.meta.url));

export function startDiscordBridge() {
  const localOnly = `--require=${JSON.stringify(bridgePreload)}`;
  const child = spawn('npx', ['--yes', 'arrpc@3.6.0', '--no-process-scanning'], {
    env: { ...process.env, ARRPC_BRIDGE_PORT: '1337',
      NODE_OPTIONS: [process.env.NODE_OPTIONS, localOnly].filter(Boolean).join(' ') },
    detached: true,
    stdio: 'ignore',
  });
  child.unref();
  return child;
}

export function createDiscordActivity({ applicationId, mode, visible, sockets = socketPaths, interval = 2000, startBridge, keepBridge = () => false, shareIssues = () => false, loadIssues, issueInterval = 60_000 }) {
  if (!validDiscordId(applicationId)) return;
  let client;
  let ready = false;
  let published;
  let issueNumbers = [];
  let issueRequest;
  let nextIssueRefresh = 0;

  function clearIssues() {
    issueRequest?.abort();
    issueRequest = undefined;
    issueNumbers = [];
    nextIssueRefresh = 0;
  }

  function refreshIssues() {
    if (!loadIssues || !shareIssues()) return clearIssues();
    if (issueRequest || Date.now() < nextIssueRefresh) return;
    const request = new AbortController();
    issueRequest = request;
    nextIssueRefresh = Date.now() + issueInterval;
    void loadIssues(request.signal).then(numbers => {
      if (!request.signal.aborted) {
        issueNumbers = [...new Set(numbers.filter(number => Number.isSafeInteger(number) && number > 0))].slice(0, 5);
      }
    }).catch(() => {
      if (!request.signal.aborted) issueNumbers = [];
    }).finally(() => {
      if (issueRequest === request) {
        issueRequest = undefined;
        refresh();
      }
    });
  }
  const failedSockets = new Set();
  let bridgeError;
  let bridge;
  let nextBridgeAttempt = 0;

  function ensureBridge() {
    if (!startBridge || bridge || Date.now() < nextBridgeAttempt) return;
    nextBridgeAttempt = Date.now() + 30_000;
    bridgeError = undefined;
    const child = startBridge();
    bridge = child;
    const release = () => { if (bridge === child) bridge = undefined; };
    child.once('error', error => {
      if (bridge === child) bridgeError = error.code === 'ENOENT' ? 'npx is unavailable' : 'arRPC could not start';
      release();
    });
    child.once('exit', code => {
      if (bridge === child) bridgeError = `arRPC exited (code ${code ?? 'unknown'})`;
      release();
    });
  }

  function stopBridge(connection) {
    const child = bridge;
    bridge = undefined;
    nextBridgeAttempt = 0;
    failedSockets.clear();
    bridgeError = undefined;
    if (!child?.pid) return;
    const terminate = () => {
      try { process.kill(-child.pid, 'SIGTERM'); } catch { /* The bridge already exited. */ }
    };
    if (connection) connection.once('close', terminate);
    else terminate();
  }

  function activity(value, details) {
    return frame(1, {
      cmd: 'SET_ACTIVITY',
      nonce: randomUUID(),
      args: {
        pid: process.pid,
        activity: value ? {
          details,
          ...(value === 'lofi' ? { state: 'Écoute du lo-fi en travaillant' } : {}),
          instance: false,
        } : null,
      },
    });
  }

  function stop({ preserveBridge = false } = {}) {
    clearIssues();
    if (!preserveBridge) stopBridge(ready && published ? client : undefined);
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
    const candidate = candidates.find(file => !failedSockets.has(file));
    if (!candidate) {
      ensureBridge();
      failedSockets.clear();
      return;
    }
    const connection = createConnection(candidate);
    client = connection;
    let data = Buffer.alloc(0);
    connection.on('error', () => connection.destroy());
    connection.on('close', () => {
      if (client !== connection) return;
      if (!ready) failedSockets.add(candidate);
      client = undefined;
      ready = false;
      published = undefined;
    });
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
            failedSockets.clear();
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
    if (!visible()) return stop();
    if (!['work', 'lofi'].includes(selected)) return stop({ preserveBridge: keepBridge() });
    refreshIssues();
    if (!client) return connect();
    const numbers = issueNumbers.map(number => `#${number}`).join(' ');
    const details = numbers ? `Travaille · ${numbers}` : 'Travaille';
    const signature = JSON.stringify([selected, details]);
    if (ready && signature !== published) {
      client.write(activity(selected, details));
      published = signature;
    }
  }

  refresh();
  const timer = setInterval(refresh, interval).unref();
  return {
    refresh,
    status() {
      if (ready && published) return 'Connected to local Discord RPC';
      if (bridgeError) return bridgeError;
      if (bridge && !ready) return 'Waiting for arRPC';
      if (client) return 'Connecting to local Discord RPC';
      return 'No active Discord RPC connection';
    },
    close() { clearInterval(timer); stop(); },
  };
}
