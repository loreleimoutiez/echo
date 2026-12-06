import { spawn, spawnSync } from 'node:child_process';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { tmpdir, userInfo } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { lastCodexReply, readCodexActivity, readCodexApproval, readCodexPrompt, codexNeedsInput, sendToCodex } from './codex-voice.mjs';
import { dockConversations } from './dock-conversations.mjs';
import { codexProcess, codexResumeId, codexSessionRollouts, savedTabArgs } from './workspace-restore.mjs';
import { workspaceDirectory, workspaceTabArgs } from './workspace-controls.mjs';
import { directoryExplorer } from './remote-directories.mjs';
import { Store } from './store.mjs';
import { buttonColors, contrastText, defaultTheme, themes } from './theme.mjs';

const shellCommand = /^(?:sh|bash|dash|zsh|fish|ksh|mksh|ash|csh|tcsh|nu)$/;

function shellActivity(pid, command, dead) {
  if (dead || !command) return;
  if (!shellCommand.test(command)) return 'working';
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
    // The parenthesized process name can itself contain spaces and parentheses.
    const [, , group, , , foregroundGroup] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    if (Number(foregroundGroup) > 0) return group === foregroundGroup ? 'ready' : 'working';
  } catch {
    // The pane process may have exited since tmux listed it.
  }
}

export function remoteCodexReader(tmux, detect = codexProcess, dock) {
  function panes() {
    const rows = tmux(['list-panes', '-s', '-t', 'echo:', '-F',
      '#{pane_id}\t#{pane_pid}\t#{pane_current_command}\t#{window_index}\t#{window_name}\t#{pane_current_path}\t#{pane_start_command}\t#{@echo_codex_waiting}\t#{pane_dead}']);
    return rows.trimEnd().split('\n').flatMap(row => {
      const [pane, pid, command, index, name, directory = '', start = '', waiting = '', dead = ''] = row.split('\t');
      if (!/^%\d+$/.test(pane) || !/^\d+$/.test(pid)) return [];
      if (dock && start.includes(dock) && start.includes('attach-session')) return [];
      // AWF may run Codex as a workflow worker in a shell pane.
      const native = command === 'awf' ? {} : detect(pid);
      const kind = native.detected || command === 'codex' ? 'codex' : /echo-tui _chat(?: |$)/.test(start) ? 'echo' : 'shell';
      return [{ pane, index, name, directory, kind, pid: native.processPid ?? pid, session: native.id ?? (kind === 'codex' ? codexResumeId(start) : undefined), rollout: native.rollout, waiting: waiting === '1', state: kind === 'shell' ? shellActivity(pid, command, dead === '1') : undefined }];
    });
  }

  const sessions = () => panes().filter(item => item.kind === 'codex');
  const status = ({ pane, index, name, waiting }) => {
    let state = readCodexActivity(tmux, pane);
    if (!['question', 'approval'].includes(state) && (waiting || state === 'unavailable')) {
      try {
        state = codexNeedsInput(tmux(['capture-pane', '-p', '-J', '-t', pane, '-S', '-24']))
          ?? (waiting ? 'attention' : state);
      } catch {
        if (waiting) state = 'attention';
      }
    }
    return { pane, index, name, state };
  };

  const drafts = new Map();
  const identity = ({ pid, session, name, directory }) => JSON.stringify([pid, session, name, directory]);
  const signature = (session, prompt) => createHash('sha256')
    .update(JSON.stringify([identity(session), prompt])).digest('base64url');
  function sessionAt(pane) {
    return sessions().find(item => item.pane === pane);
  }
  function forgetOldDrafts() {
    for (const [id, draft] of drafts) if (draft.expires <= Date.now()) drafts.delete(id);
  }

  function saveDraft(session, fields, owner) {
    forgetOldDrafts();
    if (drafts.size >= 100) drafts.delete(drafts.keys().next().value);
    const id = randomBytes(18).toString('base64url');
    drafts.set(id, { pane: session.pane, target: identity(session), ...fields, owner, expires: Date.now() + 10 * 60000 });
    return id;
  }

  return {
    list() {
      return sessions().map(status);
    },
    inventory() {
      const windows = new Map();
      for (const pane of panes()) {
        const current = windows.get(pane.index);
        const hasCodex = current?.kind === 'codex';
        const hasBusyShell = current?.kind === 'shell' && current.state === 'working';
        if (!current || (!hasCodex && pane.kind === 'codex')
          || (current.kind === 'shell' && !hasBusyShell && pane.kind === 'shell' && pane.state === 'working')) {
          windows.set(pane.index, pane);
        }
      }
      const chats = dock ? dockConversations(args => tmux(args, dock)).map(tab => ({
        pane: 'echo:' + tab.id, name: tab.name, kind: 'echo',
        ...(tab.project ? { directory: tab.directory } : {}),
      })) : [];
      return [...chats, ...Array.from(windows.values(), pane => pane.kind === 'codex'
        ? { ...status(pane), kind: pane.kind, directory: pane.directory }
        : { pane: pane.pane, index: pane.index, name: pane.name, kind: pane.kind, directory: pane.directory, ...(pane.state ? { state: pane.state } : {}) })];
    },
    preview(pane) {
      const idlePane = () => panes().find(item => item.pane === pane && (
        (item.kind === 'shell' && item.state === 'ready')
        || (item.kind === 'codex' && status(item).state === 'ready')
      ));
      const initial = idlePane();
      if (!initial) return null;
      const lines = tmux(['capture-pane', '-p', '-t', pane]).trimEnd().split('\n').slice(-6);
      if (idlePane()?.pid !== initial.pid) return null;
      return { name: initial.name, text: lines.join('\n')
        .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').slice(-1200).toWellFormed() };
    },
    reply(pane) {
      const session = sessionAt(pane);
      if (!session) return;
      const reply = lastCodexReply(session.rollout)
        ?? codexSessionRollouts(session.session).map(lastCodexReply).find(Boolean);
      return reply ? { name: session.name, reply: reply.slice(0, 12000).toWellFormed(), truncated: reply.length > 12000 } : null;
    },
    existingSession(id) {
      const session = sessions().find(item => item.session === id);
      return session && { pane: session.pane, name: session.name, existing: true };
    },
    prompt(pane) {
      const session = sessionAt(pane);
      if (session) {
        const prompt = readCodexPrompt(tmux, pane);
        return prompt ? { ...prompt, name: session.name, directory: session.directory,
          ...(prompt.options ? { signature: signature(session, prompt) } : {}) } : null;
      }
    },
    draft(pane, message, owner) {
      const session = sessionAt(pane);
      if (!session) return;
      const id = saveDraft(session, { message }, owner);
      return { id, message, name: session.name, directory: session.directory, state: readCodexActivity(tmux, pane) };
    },
    decision(pane, choice, owner) {
      const session = sessionAt(pane);
      if (!session) return;
      const numbered = /^([1-9]):([a-zA-Z0-9_-]{43})$/.exec(choice);
      if (numbered) {
        const prompt = readCodexPrompt(tmux, pane);
        const option = prompt?.options?.find(item => item.number === Number(numbered[1]));
        if (!option || signature(session, prompt) !== numbered[2]) return { changed: true };
        const distance = prompt.options.indexOf(option) - prompt.options.findIndex(item => item.selected);
        const id = saveDraft(session, { menuSignature: numbered[2], distance, choice }, owner);
        return { id, choice, label: option.label, prompt: prompt.text, name: session.name, directory: session.directory };
      }
      if (!['approve-once', 'decline'].includes(choice)) return;
      const approval = readCodexApproval(tmux, pane);
      if (!approval) return { unsupported: true };
      const id = saveDraft(session, { approval, choice }, owner);
      return { id, choice, prompt: approval, name: session.name, directory: session.directory };
    },
    send(pane, id, owner) {
      forgetOldDrafts();
      const draft = drafts.get(id);
      if (!draft || draft.pane !== pane || draft.owner !== owner) return;
      const session = sessionAt(pane);
      if (!session || identity(session) !== draft.target) {
        drafts.delete(id);
        return { changed: true };
      }
      if (draft.menuSignature) {
        drafts.delete(id);
        const prompt = readCodexPrompt(tmux, pane);
        if (!prompt?.options || signature(session, prompt) !== draft.menuSignature) return { changed: true };
        const arrows = Array(Math.abs(draft.distance)).fill(draft.distance < 0 ? 'Up' : 'Down');
        tmux(['send-keys', '-t', pane, ...arrows, 'Enter']);
        return { sent: true, name: session.name };
      }
      if (draft.approval) {
        drafts.delete(id);
        if (readCodexApproval(tmux, pane) !== draft.approval) return { changed: true };
        tmux(['send-keys', '-t', pane, draft.choice === 'approve-once' ? 'y' : 'Escape']);
        return { sent: true, name: session.name };
      }
      const state = readCodexActivity(tmux, pane);
      if (state !== 'ready') return { state };
      // Consume the confirmation before writing, so a failed network response cannot replay it.
      drafts.delete(id);
      if (!sendToCodex(tmux, pane, draft.message)) {
        drafts.set(id, draft);
        return { state: readCodexActivity(tmux, pane) };
      }
      return { sent: true, name: session.name };
    },
  };
}

const assets = {
  '/': ['text/html; charset=utf-8', 'index.html'],
  '/client.js': ['text/javascript; charset=utf-8', 'client.js'],
  '/style.css': ['text/css; charset=utf-8', 'style.css'],
  '/sw.js': ['text/javascript; charset=utf-8', 'sw.js'],
  '/manifest.webmanifest': ['application/manifest+json', 'manifest.webmanifest'],
  '/echo-192.png': ['image/png', 'echo-192.png'],
  '/echo-512.png': ['image/png', 'echo-512.png'],
};

const maxTurnBytes = 24 * 1024;

const maxVoiceBytes = 4 * 1024 * 1024;
const voiceTypes = new Set(['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg']);

async function readBytes(request, capacity) {
  let length = 0;
  const chunks = [];
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > capacity) {
      request.resume();
      return;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readTurn(request, field = 'message') {
  const bytes = await readBytes(request, maxTurnBytes);
  if (!bytes) return;
  try {
    const message = JSON.parse(bytes.toString('utf8'))?.[field];
    if (typeof message === 'string' && message.trim() && message.length <= 4000) return message.trim();
  } catch { /* Invalid requests produce a validation error. */ }
}

const cookieName = '__Host-echo_remote';
const accessDuration = 30 * 24 * 60 * 60;

function signingKeyPath(directory, socket) {
  const name = createHash('sha256').update(socket).digest('hex').slice(0, 24);
  return path.join(directory, 'remote-' + name + '.key');
}

export function forgetRemoteDevices(directory, socket) {
  rmSync(signingKeyPath(directory, socket), { force: true });
}

function signingKey(directory, socket) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const filename = signingKeyPath(directory, socket);
  const readKey = () => {
    const key = readFileSync(filename);
    if (key.length !== 32) throw Error('The saved Echo Remote signing key is invalid.');
    return key;
  };
  try {
    return readKey();
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const temporary = filename + '.' + randomBytes(8).toString('hex');
  try {
    writeFileSync(temporary, randomBytes(32), { flag: 'wx', mode: 0o600 });
    try {
      linkSync(temporary, filename);
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
    return readKey();
  } finally {
    rmSync(temporary, { force: true });
  }
}

function sameCredential(value, expected) {
  const candidate = Buffer.from(value);
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

function rememberedAccess(request, key) {
  if (!key) return false;
  const cookie = (request.headers.cookie ?? '').split(';').map(value => value.trim())
    .find(value => value.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
  const match = /^(\d{10})\.([a-zA-Z0-9_-]{22})\.([a-zA-Z0-9_-]{43})$/.exec(cookie ?? '');
  if (!match || Number(match[1]) <= Math.floor(Date.now() / 1000)) return false;
  return sameCredential(match[3], Buffer.from(createHmac('sha256', key)
    .update(match[1] + '.' + match[2]).digest('base64url')));
}

function deviceCookie(key, persist = true) {
  const lifetime = persist ? accessDuration : 12 * 60 * 60;
  const value = key ? (Math.floor(Date.now() / 1000) + lifetime) + '.' + randomBytes(16).toString('base64url') : '';
  const signature = key ? '.' + createHmac('sha256', key).update(value).digest('base64url') : '';
  return `${cookieName}=${value}${signature}; Path=/; Secure; HttpOnly; SameSite=Strict${persist || !key ? '; Max-Age=' + (key ? lifetime : 0) : ''}`;
}

function remoteThemeCss(palette) {
  const button = buttonColors(palette.accent, palette.canvas);
  return `:root{color-scheme:${contrastText(palette.canvas) === '#000000' ? 'light' : 'dark'};
    --canvas:${palette.canvas};--surface:${palette.panel};--text:${palette.text};--muted:${palette.muted};
    --accent:${palette.accent};--warning:${palette.warning};--success:${palette.success};--danger:${palette.danger};
    --button-bg:${button.bg};--button-text:${button.fg}}`;
}

export function createRemoteListener({ token, reader, conversation, pairingKey, pairingExpires = Infinity, onDevicePaired, launchCodex, history, readAudio, explorer, quotas, theme = () => themes[defaultTheme] }) {
  const credential = Buffer.from('Bearer ' + token);
  const initialPairingKey = typeof pairingKey === 'function' ? pairingKey() : pairingKey;
  const pages = new Map(Object.entries(assets).map(([route, [type, filename]]) =>
    [route, [type, readFileSync(new URL('../assets/remote/' + filename, import.meta.url))]]));
  let activeTurn = false;
  return createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const send = (status, data) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      response.end(JSON.stringify(data));
    };
    const match = /^\/api\/codex\/(\d+)\/(reply|prompt|draft|decision|send)$/.exec(request.url);
    const operation = match?.[2];
    const launch = launchCodex && /^\/api\/codex\/(open|resume)$/.exec(request.url)?.[1];
    const write = ['draft', 'decision', 'send'].includes(operation);
    let url;
    try {
      url = new URL(request.url, 'http://localhost');
    } catch {
      return send(400, { error: 'Invalid request path.' });
    }
    const browsing = url.pathname === '/api/directories' && Boolean(explorer);
    const openDirectory = explorer && /^\/api\/directories\/(shell|codex)$/.exec(url.pathname)?.[1];
    const quotaRequest = request.url === '/api/quotas' && Boolean(quotas);
    const inventory = request.url === '/api/workspace' && Boolean(reader?.inventory);
    const preview = reader?.preview && /^\/api\/workspace\/(\d+)\/preview$/.exec(url.pathname)?.[1];
    const echoTab = request.headers['x-echo-chat-tab'];
    const transcript = request.url === '/api/chat/history' && Boolean(history);
    const note = request.url === '/api/chat/voice-note' && Boolean(conversation);
    const audio = readAudio && /^\/api\/chat\/audio\/([a-f0-9-]{36})$/i.exec(request.url)?.[1];
    const chat = ['/api/chat', '/api/chat/text'].includes(url.pathname) && Boolean(conversation);
    const access = request.url === '/api/access' && Boolean(pairingKey);
    if (access ? !['GET', 'POST', 'DELETE'].includes(request.method) : request.method !== ((chat || note || write || launch || openDirectory) ? 'POST' : 'GET')) {
      return send(405, { error: 'Method not allowed for this route.' });
    }
    if (request.url === '/theme-version') return send(200, { name: theme().name });
    if (/^\/theme\.css(?:\?v=\d+)?$/.test(request.url)) {
      response.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
      return response.end(remoteThemeCss(theme()));
    }
    const asset = pages.get(request.url);
    if (asset) {
      response.writeHead(200, { 'Content-Type': asset[0] });
      return response.end(asset[1]);
    }
    if (request.url !== '/api/codex' && !match && !chat && !access && !launch && !inventory && !preview && !transcript && !note && !audio && !browsing && !openDirectory && !quotaRequest) return send(404, { error: 'Unknown route.' });
    let key;
    try {
      key = typeof pairingKey === 'function' ? pairingKey() : pairingKey;
    } catch {
      return send(503, { error: 'Echo Remote could not read its pairing credentials.' });
    }
    const expires = typeof pairingExpires === 'function' ? pairingExpires() : pairingExpires;
    const validCode = (!initialPairingKey || key?.equals(initialPairingKey))
      && Date.now() < expires && sameCredential(request.headers.authorization ?? '', credential);
    const bearer = pairingExpires === Infinity && validCode;
    const remembered = rememberedAccess(request, key);
    if (access) {
      if (request.method === 'GET') {
        if (remembered) onDevicePaired?.();
        return send(200, { remembered });
      }
      if (request.method === 'DELETE') {
        response.setHeader('Set-Cookie', deviceCookie());
        return send(200, { remembered: false });
      }
      if (validCode) {
        response.setHeader('Set-Cookie', deviceCookie(key, request.headers['x-echo-session-only'] !== '1'));
        return send(200, { remembered: true });
      }
    }
    if ((!bearer && !remembered) || access) {
      return send(401, { error: 'Enter the access code shown on the Echo computer.' });
    }
    if (chat || write || launch || openDirectory) {
      if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '')) {
        return send(415, { error: 'Send a JSON conversation message.' });
      }
      if (Number(request.headers['content-length']) > maxTurnBytes) {
        return send(413, { error: 'That message is too long.' });
      }
    }
    if (browsing || openDirectory) {
      try {
        if (browsing) {
          const offset = Number(url.searchParams.get('offset')) || 0;
          return send(200, explorer.list(url.searchParams.get('path') || undefined,
            Number.isSafeInteger(offset) && offset >= 0 ? offset : 0));
        }
        const target = await readTurn(request);
        if (response.destroyed) return;
        if (!target) return send(400, { error: 'Choose a directory first.' });
        return send(200, explorer.open(openDirectory, target));
      } catch {
        if (!response.destroyed) return send(404, { error: 'This directory is unavailable to your Linux account.' });
      }
      return;
    }
    if (launch) {
      try {
        const label = await readTurn(request);
        if (response.destroyed) return;
        if (!label) return send(400, { error: 'Supply a favorite project or session name.' });
        const result = launchCodex(launch, label);
        if (!result) return send(404, { error: 'No unique saved favorite matches that name.' });
        return send(200, result);
      } catch {
        if (!response.destroyed) return send(503, { error: 'Codex could not open that favorite.' });
      }
      return;
    }
    if (write) {
      try {
        const pane = '%' + match[1];
        const value = await readTurn(request, operation === 'draft' ? 'message' : operation === 'decision' ? 'choice' : 'id');
        if (!value) return send(400, { error: 'A message or a draft ID is required.' });
        if (response.destroyed) return;
        const owner = bearer ? request.headers.authorization : request.headers.cookie.split(';')
          .map(cookie => cookie.trim()).find(cookie => cookie.startsWith(cookieName + '='));
        const result = reader[operation](pane, value, owner);
        if (!result) return send(404, { error: 'The Codex session or draft is no longer available. Dictate again.' });
        return send(200, result);
      } catch {
        if (!response.destroyed) return send(503, { error: 'Could not verify the Codex send. Check the session before dictating again.' });
      }
      return;
    }
    if (audio) {
      try {
        const clip = readAudio(audio, echoTab);
        if (!clip || !voiceTypes.has(clip.type)) return send(404, { error: 'This recording is unavailable.' });
        response.writeHead(200, { 'Content-Type': clip.type, 'Content-Length': clip.bytes.length });
        return response.end(clip.bytes);
      } catch {
        return send(503, { error: 'This recording could not be loaded.' });
      }
    }
    if (chat || note) {
      const type = (request.headers['content-type'] ?? '').split(';')[0].trim();
      if (note && !['audio/webm', 'audio/mp4', 'audio/ogg'].includes(type)) {
        return send(415, { error: 'This recording format is unsupported.' });
      }
      if (note && Number(request.headers['content-length']) > maxVoiceBytes) {
        return send(413, { error: 'The recording exceeds 4 MB.' });
      }
      if (activeTurn) return send(409, { error: 'Echo is still answering the previous remote message.' });
      const controller = new AbortController();
      const cancel = () => controller.abort();
      response.once('close', cancel);
      activeTurn = true;
      try {
        const payload = note ? await readBytes(request, maxVoiceBytes) : await readTurn(request);
        if (!payload || !payload.length) return send(400, { error: note ? 'Send a recording of up to 4 MB.'
          : 'Send a message of up to 4,000 characters.' });
        controller.signal.throwIfAborted();
        let navigation;
        if (!note && explorer) {
          let directory;
          try {
            directory = explorer.resolve(url.searchParams.get('directory') || undefined);
          } catch {
            directory = explorer.resolve();
          }
          const tabs = reader.inventory().slice(0, 40);
          const isCodexReport = /^\/codex-report(?:\s|$)/i.test(payload);
          let reportSource;
          if (isCodexReport) {
            const target = /^\/codex-report\s+(%?\d+)(?:\s|$)/i.exec(payload)?.[1];
            if (!target) return send(400, { error: 'Use /codex-report <tab number> [focus].' });
            const tab = tabs.find(item => item.kind === 'codex' && (item.pane === target || item.index === target));
            const saved = tab && reader.reply(tab.pane);
            if (!saved) return send(409, { error: 'The selected Codex tab has no saved final reply available for a report.' });
            reportSource = { ...saved, directory: tab.directory };
          }
          navigation = { directory, selectedPane: request.headers['x-echo-codex-pane'], tabs,
            ...(reportSource ? { reportCodex: () => reportSource } : {}),
          };
        }
        const answer = await conversation(note ? undefined : payload, controller.signal, url.pathname !== '/api/chat/text',
          note ? { bytes: payload, type } : undefined, navigation, echoTab);
        if (!controller.signal.aborted) return send(200, answer);
      } catch {
        if (!controller.signal.aborted) return send(503, { error: 'Echo could not finish this reply. Try again.' });
      } finally {
        response.off('close', cancel);
        activeTurn = false;
      }
      return;
    }
    try {
      if (quotaRequest) return send(200, quotas());
      if (transcript) return send(200, history(echoTab));
      if (inventory) return send(200, reader.inventory());
      if (preview) {
        const result = reader.preview('%' + preview);
        return result ? send(200, result) : send(409, { error: 'Preview is available only when the tab is idle.' });
      }
      if (!match) return send(200, reader.list());
      if (operation === 'prompt') {
        const prompt = reader.prompt('%' + match[1]);
        if (prompt === undefined) return send(404, { error: 'That Codex pane is no longer open.' });
        return send(200, { prompt });
      }
      const reply = reader.reply('%' + match[1]);
      if (reply === undefined) return send(404, { error: 'That Codex pane is no longer open.' });
      if (reply === null) return send(404, { error: 'Echo could not find a saved final reply for this Codex session. Check the session after a reply finishes.' });
      return send(200, reply);
    } catch {
      return send(503, { error: 'The Echo workspace is unavailable.' });
    }
  });
}

export function launchRemoteCodex(tmux, reader, directory, data, mode, label) {
  const match = value => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
  const search = match(label);
  const store = new Store(data);
  let name;
  let args;
  try {
    if (mode === 'resume') {
      const favorites = JSON.parse(store.get('workspaceSessions') || '[]');
      const sessions = favorites.filter(item => item.mode === 'codex' && typeof item.name === 'string'
        && match(item.name) === search && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(item.id ?? ''));
      if (sessions.length !== 1) return;
      const session = sessions[0];
      const existing = reader.existingSession(session.id);
      if (existing) return existing;
      name = session.name;
      args = savedTabArgs(session, directory);
    } else {
      const favorites = JSON.parse(store.get('workspaceFavorites') || '[]');
      const folders = search === 'general' ? [directory] : [...new Set([directory, ...favorites])]
        .filter(folder => typeof folder === 'string' && (match(folder) === search || match(path.basename(folder)) === search));
      if (folders.length !== 1) return;
      const folder = workspaceDirectory(folders[0], directory);
      name = path.basename(folder);
      args = workspaceTabArgs('codex', folder, directory);
    }
  } finally {
    store.close();
  }
  const pane = tmux(['new-window', '-d', '-a', '-P', '-F', '#{pane_id}', '-t', 'echo:{end}', ...args]).trim();
  if (!/^%\d+$/.test(pane)) throw Error('Could not locate the new Codex pane.');
  return { pane, name };
}

export async function startRemoteListener(socket, dock, value = '4174', dataDirectory, currentTheme, share = false) {
  const port = /^\d{1,5}$/.test(value) ? Number(value) : 0;
  if (port < 1 || port > 65535) throw Error('Choose a port from 1 to 65535.');
  const token = randomBytes(18).toString('base64url');
  let pairingDeadline = 0;
  if (share) await prepareTailscale();
  function tmux(args, target = socket) {
    const result = spawnSync('tmux', ['-L', target, ...args], { encoding: 'utf8', timeout: 1500 });
    if (result.status !== 0) throw Error('Cannot read the Echo workspace.');
    return result.stdout;
  }
  tmux(['has-session', '-t', '=echo']);
  const { remoteConversation, remoteConversationAudio, remoteConversationHistory } = await import('./assistant.mjs');
  const conversationTarget = target => {
    if (!dock) return target === undefined ? { directory: process.cwd() } : undefined;
    const chats = dockConversations(args => tmux(args, dock));
    const general = chats.find(tab => !tab.project);
    const tab = target === undefined ? general : chats.find(tab => 'echo:' + tab.id === target);
    if (!tab) return;
    return { directory: tab.directory, projectInGeneralDirectory: tab.project && tab.directory === general?.directory };
  };
  const generalDirectory = () => conversationTarget()?.directory;
  const cwd = generalDirectory();
  if (!cwd) throw Error('The General conversation is unavailable.');
  const reader = remoteCodexReader(tmux, codexProcess, dock);
  const explorer = directoryExplorer(tmux, cwd, () => {
    const store = new Store(dataDirectory(cwd));
    try {
      return JSON.parse(store.get('workspaceFavorites') || '[]').filter(item => typeof item === 'string');
    } finally {
      store.close();
    }
  });
  const server = createRemoteListener({
    token,
    reader,
    explorer,
    pairingKey: () => signingKey(dataDirectory(cwd), socket),
    pairingExpires: share ? () => pairingDeadline : Infinity,
    onDevicePaired: share ? () => console.log('Echo Remote · A browser paired successfully.') : undefined,
    quotas() {
      const values = tmux(['display-message', '-p', '-t', 'echo:',
        '#{@echo_quota}\n#{@echo_openrouter}\n#{@echo_elevenlabs}']).split('\n');
      return { codex: values[0] || null, openrouter: values[1] || null, elevenlabs: values[2] || null };
    },
    theme: () => currentTheme(cwd),
    launchCodex(mode, label) {
      const current = generalDirectory();
      if (!current) throw Error('The General conversation is unavailable.');
      return launchRemoteCodex(tmux, reader, current, dataDirectory(current), mode, label);
    },
    history(target) {
      const current = conversationTarget(target);
      if (!current) throw Error('This Echo conversation is unavailable.');
      return remoteConversationHistory(current.directory, current.projectInGeneralDirectory);
    },
    readAudio(id, target) {
      const current = conversationTarget(target);
      if (!current) return;
      return remoteConversationAudio(current.directory, id, current.projectInGeneralDirectory);
    },
    conversation(message, signal, playVoice, voiceNote, navigation, target) {
      const current = conversationTarget(target);
      if (!current) throw Error('This Echo conversation is unavailable.');
      return remoteConversation(current.directory, message, signal, playVoice, voiceNote, navigation, current.projectInGeneralDirectory);
    },
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });
  if (!share) {
    console.log(`Echo Remote · http://127.0.0.1:${port}\nAccess code: ${token}\nPress Ctrl-C to stop remote access.`);
  } else {
    const ready = url => {
      pairingDeadline = Date.now() + 10 * 60_000;
      console.log(`1. Connect the phone to the same Tailscale network.\n2. Scan the QR code or open ${url}\n3. Enter this 10-minute access code: ${token}\n\nWaiting for pairing. Press Ctrl-C to stop remote access.`);
    };
    try {
      if (await shareRemote(port, ready) === 'permission' && await requestServePermission()) {
        if (await shareRemote(port, ready) === 'permission') throw Error('Tailscale still denies Serve access.');
      }
    } finally {
      await new Promise(resolve => {
        server.close(resolve);
        server.closeAllConnections();
      });
    }
  }
}

async function confirmSetup(question) {
  if (!process.stdin.isTTY) return false;
  const input = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return /^y(?:es)?$/i.test((await input.question(question + ' [y/N] ')).trim());
  } finally {
    input.close();
  }
}

function tailscaleStatus(args) {
  return spawnSync('tailscale', args, { encoding: 'utf8', timeout: 5000 });
}

async function prepareTailscale() {
  let status = tailscaleStatus(['status', '--json']);
  if (status.error?.code === 'ENOENT') {
    if (!await confirmSetup('Install Tailscale using the official Linux installer? It may request administrator permission.')) {
      throw Error('Tailscale installation is required for this setup. https://tailscale.com/download');
    }
    const stage = mkdtempSync(path.join(tmpdir(), 'echo-tailscale-'));
    const installer = path.join(stage, 'install.sh');
    try {
      const download = spawnSync('curl', ['-fsSL', 'https://tailscale.com/install.sh', '-o', installer], { stdio: 'inherit' });
      if (download.status !== 0 || spawnSync('sh', [installer], { stdio: 'inherit' }).status !== 0) {
        throw Error('Tailscale installation failed.');
      }
    } finally {
      rmSync(stage, { recursive: true, force: true });
    }
    status = tailscaleStatus(['status', '--json']);
  }
  const connected = status.status === 0 && JSON.parse(status.stdout).BackendState === 'Running';
  if (!connected) {
    if (!await confirmSetup('Start Tailscale sign-in on this computer?')
        || spawnSync('sudo', ['--', 'tailscale', 'up'], { stdio: 'inherit' }).status !== 0) {
      throw Error('Sign in to Tailscale on this computer and reopen Echo Remote.');
    }
  }
  if (spawnSync('qrencode', ['--version'], { stdio: 'ignore', timeout: 1000 }).error?.code === 'ENOENT'
      && spawnSync('apt-get', ['--version'], { stdio: 'ignore', timeout: 1000 }).status === 0
      && await confirmSetup('Install qrencode to scan the connection link with your phone?')) {
    if (spawnSync('sudo', ['--', 'apt-get', 'install', '--', 'qrencode'], { stdio: 'inherit' }).status !== 0) {
      console.log('The QR code is unavailable. Use the private HTTPS address instead.');
    }
  }
}

async function shareRemote(port, onReady) {
  const route = tailscaleStatus(['serve', 'status', '--json']);
  if (route.status !== 0) throw Error('Could not inspect Tailscale Serve.');
  const config = JSON.parse(route.stdout || '{}');
  const configurations = [config, ...Object.values(config.Foreground ?? {})];
  const occupied = httpsPort => configurations.some(value => value?.TCP?.[httpsPort]
    || Object.keys(value?.AllowFunnel ?? {}).some(host => host.endsWith(':' + httpsPort)));
  const httpsPort = [443, 8443].find(port => !occupied(port));
  if (!httpsPort) throw Error('Tailscale HTTPS ports 443 and 8443 are already in use.');
  const child = spawn('tailscale', ['serve', '--https=' + httpsPort, 'http://127.0.0.1:' + port],
    { stdio: ['inherit', 'pipe', 'pipe'] });
  const stop = () => child.kill('SIGTERM');
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  process.once('SIGHUP', stop);
  let output = '';
  let displayed = false;
  const print = (chunk, stream) => {
    stream.write(chunk);
    output = (output + chunk.toString()).slice(-4096);
    const url = /https:\/\/[a-zA-Z0-9.-]+\.ts\.net(?::\d+)?\/?(?=\s)/.exec(output)?.[0];
    if (!url || displayed) return;
    displayed = true;
    const qr = spawnSync('qrencode', ['-t', 'ANSIUTF8', '-m', '2', '--', url], { encoding: 'utf8', timeout: 1000 });
    if (qr.status === 0) process.stdout.write(qr.stdout);
    else if (qr.error?.code === 'ENOENT') console.log('Install qrencode on the host to display a QR code.');
    onReady(url);
  };
  child.stdout.on('data', chunk => print(chunk, process.stdout));
  child.stderr.on('data', chunk => print(chunk, process.stderr));
  try {
    return await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => {
        if (code === 0 || signal) resolve();
        else if (/serve config denied|sudo tailscale set --operator/i.test(output)) resolve('permission');
        else reject(Error('Tailscale Serve could not start. Check the message above.'));
      });
    });
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    process.off('SIGHUP', stop);
  }
}

async function requestServePermission() {
  const username = userInfo().username;
  const args = ['tailscale', 'set', '--operator=' + username];
  if (!await confirmSetup(`Allow ${username} to manage Tailscale on this computer so Echo can start Serve?`)) {
    throw Error('Tailscale Serve requires operator permission.');
  }
  const result = spawnSync('sudo', ['--', ...args], { stdio: 'inherit' });
  if (result.status !== 0) throw Error('Tailscale operator permission could not be granted.');
  return true;
}
