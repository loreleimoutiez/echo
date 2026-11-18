import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { contextFor, serializeContext } from './assistant-context.mjs';
import { customizationCommands, customizationHelp } from './chat-customization.mjs';
import { handoffCommands, handoffHelp } from './handoff.mjs';
import { Audio } from './audio.mjs';
import { createPresence } from './presence.mjs';
import { DEFAULT_IDENTITY, DEFAULT_PROFILE, Store } from './store.mjs';

const execute = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const controls = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
const print = (text = '') => console.log(String(text).replace(controls, ''));
const commands = `/help                  Show chat and workspace shortcuts
/history               Show recent messages for this project
/identity [text]       View or set Echo's working style
/profile [text]        View or set your goals and collaboration preferences
/vision [text]         View or set this project's product brief
/reference <title> | <keywords> | <text>
                       Save a project reference (comma-separated keywords)
/references            List available references
${customizationHelp}
/remember <text>       Save a project memory
/personal <text>       Save a personal memory
/memory                Review saved memories and pending proposals
/accept <id>           Activate a proposed memory
/edit <id> <text>      Correct a memory
/forget <id>           Remove a memory
/summary [text]        View or replace the rolling summary
/tabs                  List workspace tabs
/capture <index>       Attach a tab's recent output to your next turn
${handoffHelp}
/speak                 Play the last Echo reply using ElevenLabs
/voice                 Toggle automatic voice playback
/quota                 Refresh and show Codex usage windows
/quit                  Close this chat tab

Ctrl-b t opens a shell, Ctrl-b Shift-c opens Codex, Ctrl-b e opens Echo,
and Ctrl-b w lists tabs. Use a shell to open tabs in other directories.`;

function findCodex() {
  const lookup = spawnSync('which', ['codex'], { encoding: 'utf8' });
  if (lookup.status !== 0) throw Error('Codex CLI is required and must be on PATH.');
  return path.resolve(lookup.stdout.replace(/\n$/, ''));
}

async function ask(request, cwd, signal) {
  const executable = findCodex();
  const storage = mkdtempSync(path.join(tmpdir(), 'echo-awf-'));
  const env = {
    ...process.env,
    AWF_AUDIT_LOG: 'off',
    PATH: `${path.join(root, 'providers')}:${process.env.PATH}`,
    ECHO_CODEX_EXECUTABLE: executable,
  };
  delete env.ELEVENLABS_API_KEY;
  try {
    let result;
    try {
      result = await execute('awf', [
        '--no-color', '--storage', storage, 'run', path.join(root, 'workflows/assistant.yaml'),
        '--input', `context=${request}`,
      ], {
        cwd, signal, maxBuffer: 2 * 1024 * 1024, env,
      });
    } catch (error) {
      if (signal.aborted) throw Error('Turn cancelled.');
      if (error.code === 'ENOENT') throw Error('AWF is required and must be on PATH.');
      const runId = error.stdout?.match(/^Workflow ID: ([\da-f-]+)\s*$/m)?.[1];
      const statePath = runId && path.join(storage, 'states', `${runId}.json`);
      const step = statePath && existsSync(statePath)
        ? JSON.parse(readFileSync(statePath, 'utf8')).States?.reply : null;
      const detail = (step?.Stderr || step?.Error || error.stderr || error.stdout || '').trim().slice(-1600);
      throw Error(detail || 'The AWF workflow failed.');
    }
    const id = result.stdout.match(/^Workflow ID: ([\da-f-]+)\s*$/m)?.[1];
    if (!id) throw Error('AWF did not report a workflow ID.');
    const state = JSON.parse(readFileSync(path.join(storage, 'states', `${id}.json`), 'utf8'));
    const response = state.States?.reply?.JSON;
    if (state.Status !== 'completed' || typeof response?.reply !== 'string' || !response.reply.trim()) {
      throw Error('AWF returned no usable Echo reply.');
    }
    return response;
  } finally {
    rmSync(storage, { recursive: true, force: true });
  }
}

function tmux(args) {
  const socket = process.env.ECHO_TMUX_SOCKET;
  if (!socket) throw Error('Open Echo in its workspace to use tabs.');
  const result = spawnSync('tmux', ['-L', socket, ...args], { encoding: 'utf8' });
  if (result.status !== 0) throw Error(result.stderr?.trim() || 'tmux could not access the tab.');
  return result.stdout;
}

export async function chat() {
  for (const name of ['.env.local', '.env']) {
    const file = path.join(root, name);
    if (existsSync(file)) process.loadEnvFile(file);
  }
  const cwd = process.cwd();
  const store = new Store(process.env.ECHO_DATA_DIR || path.join(root, '.data'));
  for (const [key, previous, previousDefault] of [
    ['workspacePersona', 'identity', DEFAULT_IDENTITY],
    ['workspaceProfile', 'profile', DEFAULT_PROFILE],
  ]) {
    const saved = store.get(previous);
    if (!store.get(key) && saved && saved !== previousDefault) store.set(key, saved);
  }
  const id = `workspace-${createHash('sha256').update(cwd).digest('hex')}`;
  store.session(id, 'Echo', cwd);
  const customize = customizationCommands(store, cwd, id, print);
  let lastReply = store.getMessages(id).findLast(row => row.role === 'assistant')?.text;
  let capture;
  let turn;
  const input = createInterface({ input: process.stdin, output: process.stdout, prompt: 'You › ' });
  const presence = createPresence();
  const audio = new Audio(store, { onPlayback: presence.playback });
  function shutdown() {
    turn?.abort();
    audio.stopPlayback();
    void presence.close();
    input.close();
  }
  const signals = ['SIGHUP', 'SIGINT', 'SIGTERM'];
  for (const signal of signals) process.on(signal, shutdown);
  if (process.stdin.isTTY) input.on('close', shutdown);
  input.on('SIGINT', () => {
    if (turn) turn.abort();
    else if (audio.controller) audio.stopPlayback();
    else input.close();
  });

  const handoff = handoffCommands({
    cwd, print, input, tmux, findCodex,
    previewText: text => process.stdout.write(text + '\n'),
    draft: async focus => {
      if (focus.length > 16000) throw Error('Focus may contain up to 16,000 characters.');
      const session = store.getSession(id);
      const request = serializeContext(contextFor(store, session, focus, capture, { handoff: true }));
      turn = new AbortController();
      print('Echo is drafting a Codex brief…');
      return (await ask(request, cwd, turn.signal)).reply;
    },
  });

  function memory(identifier) {
    const visible = [...store.memories(cwd), ...store.memories(cwd, { pending: true })];
    const matches = visible.filter(row => identifier && row.id.startsWith(identifier));
    if (matches.length !== 1) throw Error('Supply a unique memory ID from /memory.');
    return matches[0];
  }

  async function command(line) {
    const [, name, value = ''] = line.match(/^\/(\S+)(?:\s+(.*))?$/) || [];
    if (customize(name, value) || await handoff(name, value)) return true;
    switch (name) {
      case 'help': print(commands); break;
      case 'quota': print(await presence.quota()); break;
      case 'history':
        for (const row of store.getMessages(id).slice(-14)) print(`${row.role === 'user' ? 'You' : 'Echo'} › ${row.text}`);
        break;
      case 'profile':
        if (value) store.set('workspaceProfile', value.slice(0, 4000));
        print(store.get('workspaceProfile') || 'No profile set.');
        break;
      case 'vision':
        if (value) store.saveCard({ id: `vision-${id}`, title: 'Product vision', cwd, text: value });
        print(store.card(`vision-${id}`)?.text || 'No product vision set.');
        break;
      case 'reference': {
        const [title, keywords, ...body] = value.split('|').map(part => part.trim());
        const text = body.join(' | ');
        if (!title || !text) throw Error('Usage: /reference <title> | <keywords> | <text>');
        const prior = store.cards(cwd).find(card => card.cwd === cwd && card.title === title
          && card.id !== `vision-${id}` && !store.isLoreEntry(card.id));
        store.saveCard({ id: prior?.id, title, keywords, text, cwd });
        print('Reference saved.');
        break;
      }
      case 'references':
        for (const card of store.cards(cwd)) {
          if (card.id !== `vision-${id}`) print(`${card.title} [${card.keywords || 'always'}] · ${card.text}`);
        }
        break;
      case 'remember':
      case 'personal': {
        const saved = store.addMemory(value, { scope: name === 'personal' ? 'personal' : 'project', cwd });
        store.approve(saved);
        print(`Saved ${saved}`);
        break;
      }
      case 'memory':
        for (const row of [...store.memories(cwd), ...store.memories(cwd, { pending: true })]) {
          print(`${row.id.slice(0, 8)}  ${row.scope} · ${row.state}  ${row.text}`);
        }
        break;
      case 'accept': store.approve(memory(value).id); print('Memory accepted.'); break;
      case 'forget': store.forget(memory(value).id); print('Memory removed.'); break;
      case 'edit': {
        const [, identifier, text] = value.match(/^(\S+)\s+(.+)$/) || [];
        if (!text) throw Error('Usage: /edit <id> <text>');
        store.editMemory(memory(identifier).id, text);
        print('Memory updated.');
        break;
      }
      case 'summary':
        if (value) store.summary(id, value.slice(0, 3000));
        print(store.getSession(id).summary || 'No summary yet.');
        break;
      case 'tabs':
        print(tmux(['list-windows', '-t', 'echo:', '-F', '#{window_index}  #{window_name}  #{pane_current_path}']).trimEnd());
        break;
      case 'capture':
        if (!/^\d+$/.test(value)) throw Error('Use /tabs to find a tab index.');
        capture = tmux(['capture-pane', '-p', '-t', `echo:${value}`, '-S', '-80']).trim().slice(-6000);
        print('Terminal output attached to the next message.');
        break;
      case 'speak':
        if (!lastReply) throw Error('There is no reply to play.');
        await audio.speak(lastReply, { languageCode: null });
        break;
      case 'voice': {
        const enabled = store.get('autoVoice') !== 'true';
        store.set('autoVoice', enabled);
        print(`Automatic voice ${enabled ? 'on' : 'off'}.`);
        break;
      }
      case 'quit': return false;
      default: print('Unknown command. Try /help.');
    }
    return true;
  }

  print(`Echo · ${cwd}`);
  print('Start a conversation or type /help. Ctrl-b opens workspace shortcuts.');
  input.prompt();
  try {
    for await (const raw of input) {
      const line = raw.trim();
      try {
        if (line.startsWith('/')) {
          if (!await command(line)) break;
        } else if (line) {
          if (line.length > 16000) throw Error('Messages may contain up to 16,000 characters.');
          const session = store.getSession(id);
          const request = serializeContext(contextFor(store, session, line, capture));
          turn = new AbortController();
          print('Echo is thinking…');
          const response = await ask(request, cwd, turn.signal);
          turn = undefined;
          capture = undefined;
          let pending = 0;
          store.transaction(() => {
            const summaryUnchanged = store.getSession(id).summary === session.summary;
            store.message(id, 'user', line);
            const source = store.message(id, 'assistant', response.reply);
            if (summaryUnchanged && typeof response.summary === 'string') {
              store.summary(id, response.summary.slice(0, 3000));
            }
            for (const proposal of Array.isArray(response.memories) ? response.memories.slice(0, 3) : []) {
              if (!['personal', 'project'].includes(proposal?.scope) || typeof proposal.text !== 'string'
                || !proposal.text.trim() || proposal.text.length > 3000) continue;
              const memoryId = store.addMemory(proposal.text, { scope: proposal.scope, cwd, state: 'pending', source });
              if (store.memory(memoryId)?.source === source) pending++;
            }
            store.set(`lastReferences:${id}`, JSON.stringify(JSON.parse(request).references));
          });
          lastReply = response.reply;
          print(`\nEcho › ${lastReply}\n`);
          if (pending) print(`${pending} memory proposal(s) ready to review with /memory.`);
          if (store.get('autoVoice') === 'true') await audio.speak(lastReply, { languageCode: null });
        }
      } catch (error) {
        print(error.message);
      } finally {
        turn = undefined;
      }
      input.prompt();
    }
  } finally {
    input.off('close', shutdown);
    input.close();
    try {
      await Promise.all([audio.close(), presence.close()]);
    } finally {
      for (const signal of signals) process.off(signal, shutdown);
      store.close();
    }
  }
}
