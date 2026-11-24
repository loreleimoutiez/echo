import { execFile, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { contextFor, serializeContext } from './assistant-context.mjs';
import { customizationCommands, customizationHelp } from './chat-customization.mjs';
import { handoffCommands, handoffHelp } from './handoff.mjs';
import { createWorkspaceChatUI } from './workspace-chat-ui.mjs';
import { createWorkspaceVoice } from './workspace-voice.mjs';
import { systemDetails, systemInfo, systemSummary } from './system-info.mjs';
import { isAccent, savedTheme, themes, tmuxThemeCommands } from './theme.mjs';
import { confirmConversationReset, maxVoiceVolume, parseVoiceVolume, resetWarning, resetInstruction, tmuxArgument, workspaceDirectory, workspaceTabArgs } from './workspace-controls.mjs';
import { codexComposerReady, createCodexVoice, lastCodexReply } from './codex-voice.mjs';
import { codexProcess } from './workspace-restore.mjs';
import { prepareWatchSummary, readWatchSummary } from './watch-summary.mjs';
import { Audio } from './audio.mjs';
import { isOpenRouter, readOpenRouterQuota } from './openrouter-quota.mjs';
import { createDiscordActivity, validDiscordId } from './discord-activity.mjs';
import { createPresence } from './presence.mjs';
import { DEFAULT_IDENTITY, DEFAULT_PROFILE, DEFAULT_VOICE_ID, Store } from './store.mjs';

const execute = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const controls = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
const printPlain = (text = '') => console.log(String(text).replace(controls, ''));
const commands = `/help                  Show chat and workspace shortcuts
/history               Show recent messages for this project
/clear                 Clear the visible chat while keeping its history
/reload                Reload Echo and keep Shell and Codex tabs open
/settings              Open Echo customization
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
/watch                 Share a summary or excerpt from a Codex tab
${handoffHelp}
/retry                 Retry the latest failed message
/copy                  Copy the last Echo reply
/discord [off|work|lofi] Set Discord activity
/volume [0-${maxVoiceVolume}]        View or set Echo's voice volume
/speak                 Play the last Echo reply using ElevenLabs
/voice                 Toggle automatic voice playback
/welcome-voice         Toggle the prerecorded startup greeting
/welcome-generate      Generate and save the ElevenLabs startup greeting
/quota                 Refresh provider usage
/quit                  Close this chat tab
/reset-conversations   Clear all Echo conversations after confirmation
/system                Show disk, memory, and available temperatures
/theme [name]          View or select a color theme
/theme-accent [color]  View or set a custom hex accent
/theme-invert          Swap the theme background and text colors
/workspace             Open the workspace launcher (F5)

Ctrl-b t opens a shell, Ctrl-b Shift-c opens Codex, Ctrl-b e opens Echo,
and Ctrl-b w lists tabs. Use a shell to open tabs in other directories.`;

const voiceHelp = `
/mic                   Toggle microphone recording (F2)
/mic-send              Record or stop and send dictation directly (F4)
/call                  Start or stop simulated call mode (F3)
F2 ends the current spoken turn during a call.
Escape or Ctrl-C cancels voice activity. Enter sends an edited transcript.
In a call, ask Echo to open Codex in a saved folder, dictate to that tab,
or read the latest Codex reply. Confirm spoken messages before sending.
`;

function findCodex() {
  const lookup = spawnSync('which', ['codex'], { encoding: 'utf8' });
  if (lookup.status !== 0) throw Error('Codex CLI is required and must be on PATH.');
  return path.resolve(lookup.stdout.replace(/\n$/, ''));
}

const workflowPath = path.join(root, 'workflows/assistant.yaml');

function compatibleOptions(provider, key) {
  if (provider === 'codex') return;
  if (provider !== 'openai-compatible') {
    throw Error('ECHO_CHAT_PROVIDER must be codex or openai-compatible.');
  }
  let url;
  try {
    url = new URL(process.env.ECHO_CHAT_BASE_URL);
  } catch {
    throw Error('Set ECHO_CHAT_BASE_URL to a Chat Completions API base URL.');
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!(url.protocol === 'https:' || (loopback && url.protocol === 'http:'))
      || url.username || url.password || url.search || url.hash || /[?#]/.test(url.href)) {
    throw Error('ECHO_CHAT_BASE_URL must use HTTPS or loopback HTTP, with no credentials, query, or fragment.');
  }
  const model = process.env.ECHO_CHAT_MODEL?.trim();
  if (!model || model.includes('{{')) throw Error('Set ECHO_CHAT_MODEL to a valid model identifier.');
  if (!key && !loopback) throw Error('Set ECHO_CHAT_API_KEY for the compatible provider.');
  if (key && (url.href.includes(key) || model.includes(key))) {
    throw Error('Keep ECHO_CHAT_API_KEY separate from the base URL and model.');
  }
  return { base_url: url.href.replace(/\/+$/, ''), model };
}

function replyFailure(stderr, stdout, storage, compatible) {
  const runId = stdout?.match(/^Workflow ID: ([\da-f-]+)\s*$/m)?.[1];
  let step;
  if (runId) {
    try {
      step = JSON.parse(readFileSync(path.join(storage, 'states', `${runId}.json`), 'utf8')).States?.reply;
    } catch {
      // Early failures may leave no readable state.
    }
  }
  const diagnostic = [step?.Stderr, step?.Error, stderr, stdout].filter(value => typeof value === 'string').join('\n');
  const provider = compatible ? 'The chat provider' : 'Codex';
  if (/context window|context.length.exceeded|prompt is too long|too many input tokens/i.test(diagnostic)) {
    return `${provider} rejected the context as too large. Try a shorter message or reduce the persona, references, or attached terminal output.`;
  }
  if (/rate.limit|insufficient.quota|usage limit|429 too many requests/i.test(diagnostic)) {
    return `${provider} reported a usage limit. Check your quota and retry when it resets.`;
  }
  if (/unauthorized|not logged in|not authenticated|invalid.api.key|authentication failed|(?:HTTP|status(?: code)?[: ]+)\s*401\b/i.test(diagnostic)) {
    return compatible ? 'The chat provider rejected authentication. Check its API key.'
      : 'Codex rejected authentication. Run codex login, then retry.';
  }
  if (/execution timed out|context deadline exceeded|deadline exceeded|ETIMEDOUT/i.test(diagnostic)) {
    return `${provider} did not finish in time. Try again.`;
  }
  if (/connection (?:refused|reset)|failed to connect|network error|stream disconnected|ECONNREFUSED|ECONNRESET/i.test(diagnostic)) {
    return `${provider} reported a connection problem. Check the connection and try again.`;
  }
  if (compatible && /(?:HTTP|status(?: code)?[: ]+)\s*402\b/i.test(diagnostic)) {
    return 'The chat provider rejected the request for insufficient credits. Check its balance.';
  }
  if (compatible && /model.not.found|model (?:is )?(?:unavailable|not supported|does not exist)|no endpoints found for/i.test(diagnostic)) {
    return 'The configured chat model is unavailable. Check the model name or try again later.';
  }
  if (compatible && /(?:HTTP|status(?: code)?[: ]+)\s*5\d\d\b/i.test(diagnostic)) {
    return 'The chat provider reported a server error. Try again in a moment.';
  }
  if (compatible) return 'AWF compatible chat failed before Echo received a reply. The provider did not report a specific cause.';
  return 'The AWF workflow failed before Echo received a reply. Try again, or check whether Codex can reply in a Codex tab.';
}

function compatibleReply(step) {
  if (step?.JSON) return step.JSON;
  const output = typeof step?.Output === 'string' ? step.Output.trim() : '';
  if (!output) return undefined;
  const body = output.match(/^```(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*$/i)?.[1] ?? output;
  try {
    return JSON.parse(body);
  } catch {
    if (body.trimStart().startsWith('{')) throw Error('The chat model returned incomplete or invalid JSON. Try again.');
    return { reply: output };
  }
}

async function ask(request, cwd, signal, compatible, key) {
  const executable = compatible ? undefined : findCodex();
  const storage = mkdtempSync(path.join(tmpdir(), 'echo-awf-'));
  const env = { ...process.env, AWF_AUDIT_LOG: 'off' };
  delete env.ELEVENLABS_API_KEY;
  delete env.ECHO_CHAT_API_KEY;
  try {
    let workflow = workflowPath;
    let args = [];
    if (compatible) {
      workflow = path.join(storage, 'assistant.yaml');
      const template = readFileSync(workflowPath, 'utf8');
      // JSON flow mappings are valid YAML and quote both option values.
      const generated = template.replace(/^    provider: codex$/m, () =>
        '    provider: openai_compatible\n    options: ' + JSON.stringify(compatible))
        .replace(/^    output_format: json$/m, '    output_format: text');
      if (generated === template) throw Error('The Echo workflow is missing its provider declaration.');
      writeFileSync(workflow, generated, { mode: 0o600 });
      env.OPENAI_API_KEY = key;
      args = ['--skip-plugins'];
    } else {
      env.PATH = `${path.join(root, 'providers')}:${process.env.PATH}`;
      env.ECHO_CODEX_EXECUTABLE = executable;
    }
    let result;
    try {
      result = await execute('awf', [
        '--no-color', '--storage', storage, 'run', workflow, '--output', 'buffered', ...args,
        '--input', `context=${request}`,
      ], {
        cwd: compatible ? storage : cwd, signal, maxBuffer: 2 * 1024 * 1024, env,
      });
    } catch (error) {
      if (signal.aborted) throw Error('Turn cancelled.');
      if (error.code === 'ENOENT') throw Error('AWF is required and must be on PATH.');
      throw Error(replyFailure(error.stderr, error.stdout, storage, compatible));
    }
    const id = result.stdout.match(/^Workflow ID: ([\da-f-]+)\s*$/m)?.[1];
    if (!id) throw Error('AWF did not report a workflow ID.');
    let state;
    try {
      state = JSON.parse(readFileSync(path.join(storage, 'states', `${id}.json`), 'utf8'));
    } catch (error) {
      if (compatible) throw Error('AWF did not return a readable chat result.');
      throw error;
    }
    if (state.Status !== 'completed') throw Error(replyFailure(result.stderr, result.stdout, storage, compatible));
    const response = compatible ? compatibleReply(state.States?.reply) : state.States?.reply?.JSON;
    if (compatible && key && JSON.stringify(response)?.includes(JSON.stringify(key).slice(1, -1))) {
      throw Error('The compatible provider returned an unsafe reply.');
    }
    if (typeof response?.reply !== 'string' || !response.reply.trim()) {
      throw Error('AWF returned no usable Echo reply.');
    }
    return response;
  } finally {
    rmSync(storage, { recursive: true, force: true });
  }
}

function tmux(args, socket = process.env.ECHO_TMUX_SOCKET) {
  if (!socket) throw Error('Open Echo in its workspace to use tabs.');
  const result = spawnSync('tmux', ['-L', socket, ...args], { encoding: 'utf8' });
  if (result.status !== 0) throw Error(result.stderr?.trim() || 'tmux could not access the tab.');
  return result.stdout;
}

export async function chat({ welcome = false } = {}) {
  for (const name of ['.env.local', '.env']) {
    const file = path.join(root, name);
    if (existsSync(file)) process.loadEnvFile(file);
  }
  const provider = process.env.ECHO_CHAT_PROVIDER ?? 'codex';
  const key = process.env.ECHO_CHAT_API_KEY?.trim() ?? '';
  const managementKey = process.env.ECHO_OPENROUTER_MANAGEMENT_KEY?.trim();
  delete process.env.ECHO_OPENROUTER_MANAGEMENT_KEY;
  delete process.env.ECHO_CHAT_API_KEY;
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
  let generation = store.conversationGeneration();
  store.session(id, 'Echo', cwd);
  const messages = store.getMessages(id);
  let lastReply = messages.findLast(row => row.role === 'assistant')?.text;
  let capture;
  let failedTurn;
  const watchSummaries = new Map();
  let turn;
  const interactive = process.stdin.isTTY && process.stdout.isTTY && process.env.TERM !== 'dumb';
  const lifetime = new AbortController();
  function shutdown() {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    turn?.abort();
    voice?.cancel();
    audio.stopPlayback();
    input.close();
    void presence.close();
  }
  function interrupt() {
    if (voice?.cancel()) return;
    if (turn) turn.abort();
    else if (audio.controller) audio.stopPlayback();
    else shutdown();
  }
  const audio = new Audio(store, { english: interactive, onPlayback: active => {
    if (ui) ui.playback(active);
  } });
  const presence = createPresence({
    autoQuota: true,
    voiceEnabled: customVoiceConfigured,
    readVoice: signal => audio.remainingQuota(signal),
    readRouter: isOpenRouter(provider, process.env.ECHO_CHAT_BASE_URL)
      ? signal => readOpenRouterQuota({ key, managementKey, signal })
      : undefined,
  });
  const welcomeJobs = new Map();
  function customVoiceConfigured() {
    const saved = store.get('voiceId');
    return Boolean(process.env.ELEVENLABS_VOICE_ID?.trim() ||
      (saved && (saved !== DEFAULT_VOICE_ID || store.get('voiceConfigured') === 'true')));
  }

  async function generateWelcome(force = false) {
    if (!customVoiceConfigured()) throw Error('Set an ElevenLabs voice ID before generating a greeting.');
    const voice = audio.voice();
    const file = audio.welcomePath(voice);
    if (!force && existsSync(file)) return Promise.resolve();
    if (!welcomeJobs.has(file)) {
      welcomeJobs.set(file, audio.generateWelcome(voice, lifetime.signal).finally(() => welcomeJobs.delete(file)));
    }
    return welcomeJobs.get(file);
  }

  function prepareWelcome() {
    if (!ui || typeof audio.voice !== 'function' || !process.env.ELEVENLABS_API_KEY
      || !customVoiceConfigured() || store.get('welcomeVoice') === 'false') return;
    void generateWelcome().catch(() => {
      if (!lifetime.signal.aborted) ui.status('Could not generate the ElevenLabs greeting.');
    });
  }

  const voiceCodex = process.env.ECHO_TMUX_SOCKET ? createCodexVoice({
    cwd,
    tabs: () => workspaceTabs().filter(tab => tab.codex),
    favorites: favoritePaths,
    open: directory => tmux(['new-window', '-P', '-F', '#{window_id}', '-t', 'echo:',
      ...workspaceTabArgs('codex', directory, cwd)]).trim(),
    send: (tab, message) => {
      const screen = tmux(['capture-pane', '-p', '-e', '-t', tab.pane]);
      const cursor = tmux(['display-message', '-p', '-t', tab.pane, '#{pane_in_mode} #{cursor_y}']).trim();
      const row = /^0 (\d+)$/.exec(cursor)?.[1];
      if (row === undefined || !codexComposerReady(screen, Number(row))) return false;
      const buffer = `echo-voice-${createHash('sha256').update(tab.pane + String(Date.now())).digest('hex').slice(0, 12)}`;
      tmux(['set-buffer', '-b', buffer, '--', tmuxArgument(message.replace(controls, '')),
        ';', 'paste-buffer', '-p', '-d', '-b', buffer, '-t', tab.pane, ';', 'send-keys', '-t', tab.pane, 'Enter']);
      return true;
    },
    read: tab => lastCodexReply(tab.rollout),
    summarize: async (reply, line, signal) => {
      const compatible = compatibleOptions(provider, key);
      const context = contextFor(store, store.getSession(id), line, reply.slice(0, 12000).toWellFormed());
      context.workspaceAccess = !compatible;
      context.mode = 'codex-summary';
      return (await ask(serializeContext(context), cwd, signal, compatible, key)).reply;
    },
  }) : undefined;

  const voice = interactive ? createWorkspaceVoice({
    audio,
    status: value => ui.voiceStatus(value),
    insert: value => ui.insertTranscript(value),
    submit: async (line, signal) => {
      syncConversations();
      const spoken = await voiceCodex?.handle(line, signal);
      if (spoken === undefined) return submitWithRecovery({ text: line, hasTranscript: true }, signal);
      ui.append(line, 'user');
      ui.append(spoken, 'assistant');
      return spoken;
    },
    onCancel: () => voiceCodex?.cancel(),
    autoVoice: () => store.get('autoVoice') === 'true',
    report: error => print(error),
  }) : undefined;
  let palette = savedTheme(key => store.get(key));
  function refreshTheme() {
    const updated = savedTheme(key => store.get(key));
    if (JSON.stringify(updated) === JSON.stringify(palette)) return;
    palette = updated;
    ui?.refreshTheme();
  }
  function syncTheme() {
    if (!process.env.ECHO_TMUX_SOCKET || !process.env.TMUX_PANE) return;
    for (const socket of [process.env.ECHO_TMUX_SOCKET, process.env.ECHO_DOCK_SOCKET].filter(Boolean)) {
      try { tmux(tmuxThemeCommands(palette), socket); } catch { /* The workspace may be closing. */ }
    }
  }
  if (interactive) syncTheme();
  function copyText(value) {
    tmux(['set-buffer', '-w', '--', tmuxArgument(value.replace(controls, ''))]);
  }

  const ui = interactive ? createWorkspaceChatUI({
    cwd, messages, commands: commands + '\n' + voiceHelp, interrupt, shutdown, voice,
    copyText: process.env.ECHO_TMUX_SOCKET ? copyText : undefined,
    favoriteSessions,
    saveSessionFavorite: (tab, session) => {
      const directory = workspaceDirectory(tab.directory, cwd);
      const mode = tabMode(tab);
      const id = session;
      if (mode === 'codex' && id && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id)) {
        throw Error('Enter a Codex session UUID, or leave the field empty for the resume picker.');
      }
      const favorite = { mode, directory, name: tab.name, ...(mode === 'codex' && id ? { id } : {}) };
      store.transaction(() => {
        const items = favoriteSessions();
        if (!items.some(item => sameFavorite(item, favorite))) items.push(favorite);
        store.set('workspaceSessions', JSON.stringify(items));
      });
    },
    removeSessionFavorite: favorite => store.transaction(() => {
      store.set('workspaceSessions', JSON.stringify(favoriteSessions().filter(item => !sameFavorite(item, favorite))));
    }),
    openSessionFavorite,
    workspacePresets,
    saveWorkspacePreset: name => {
      if (name.length > 80) throw Error('Use a name of up to 80 characters.');
      const tabs = workspaceTabs().map(tab => ({
        mode: tabMode(tab), directory: tab.directory, name: tab.name, id: tab.session,
      })).filter(tab => tab.directory);
      if (!tabs.length) throw Error('There are no tabs to save.');
      store.transaction(() => {
        const presets = workspacePresets();
        if (presets.some(preset => preset.name === name)) throw Error('A saved workspace already has this name.');
        presets.push({ name, tabs });
        store.set('workspacePresets', JSON.stringify(presets));
      });
    },
    removeWorkspacePreset: name => store.transaction(() => {
      store.set('workspacePresets', JSON.stringify(workspacePresets().filter(preset => preset.name !== name)));
    }),
    favoritePaths,
    toggleFavorite: (value, addOnly = false) => store.transaction(() => {
      const favorites = favoritePaths();
      const directory = favorites.includes(value) ? value : workspaceDirectory(value, cwd);
      const index = favorites.indexOf(directory);
      if (index < 0) favorites.unshift(directory);
      else if (!addOnly) favorites.splice(index, 1);
      store.set('workspaceFavorites', JSON.stringify(favorites));
      return index < 0;
    }),
    workspaceTabs,
    leaveWorkspace: process.env.ECHO_TMUX_SOCKET
      ? () => tmux(['detach-client', '-s', 'echo'])
      : undefined,
    tabAction: (action, id) => {
      if (!/^@\d+$/.test(id)) throw Error('Invalid workspace tab.');
      tmux([action === 'switch' ? 'select-window' : 'kill-window', '-t', id]);
    },
    launch: (mode, directory) => tmux(['new-window', '-t', 'echo:', ...workspaceTabArgs(mode, directory, cwd)]),
    reset,
    theme: () => palette,
    workspaceBackground: Boolean(process.env.ECHO_TMUX_SOCKET && process.env.TMUX_PANE),
    overview: () => {
      const info = systemInfo(cwd);
      return { info, profile: store.get('workspacePersonaName') || (store.get('workspacePersona') ? 'Custom' : 'Default'),
        summary: systemSummary(info), compact: systemSummary(info, true), details: systemDetails(info),
        quotas: presence.snapshot() };
    },
    memories: visibleMemories,
    contextUsed: lastContext,
    welcomeGenerate: () => generateWelcome(true),
    watchTabs: codexTabs,
    watchPreview: pane => {
      if (!codexTabs().some(tab => tab.pane === pane)) throw Error('This Codex pane has closed.');
      const excerpt = tmux(['capture-pane', '-p', '-t', pane, '-S', '-24'])
        .replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').trimEnd().split('\n').slice(-24).join('\n').slice(-2500).trim().toWellFormed();
      if (!excerpt) throw Error('This Codex pane has no visible output.');
      return excerpt;
    },
    watchPrepare: pane => {
      if (!codexTabs().some(tab => tab.pane === pane)) throw Error('This Codex pane has closed.');
      const request = prepareWatchSummary();
      watchSummaries.set(pane, request);
    },
    watchPaste: pane => {
      const request = watchSummaries.get(pane);
      if (!request || !codexTabs().some(tab => tab.pane === pane)) throw Error('This Codex pane has closed.');
      if (request.pasted) throw Error('This request was already pasted.');
      const window = tmux(['display-message', '-p', '-t', pane, '#{window_id}']).trim();
      if (!/^@\d+$/.test(window)) throw Error('This Codex tab has closed.');
      const buffer = request.start;
      tmux(['set-buffer', '-b', buffer, '--', request.prompt,
        ';', 'paste-buffer', '-p', '-d', '-b', buffer, '-t', pane,
        ';', 'select-window', '-t', window, ';', 'select-pane', '-t', pane]);
      request.pasted = true;
    },
    watchSummary: pane => {
      const request = watchSummaries.get(pane);
      if (!request) throw Error('Prepare a summary request for this pane first.');
      return readWatchSummary(tmux(['capture-pane', '-p', '-J', '-t', pane, '-S', '-120']), request);
    },
    watchHasRequest: pane => watchSummaries.has(pane),
    watchAttach: excerpt => { capture = { text: excerpt, watch: true }; },
    watchPending: () => Boolean(capture?.watch),
    watchClear: () => { if (capture?.watch) capture = undefined; },
    settings: (name, value, output) => {
      syncConversations();
      return runSettings(name, value, output);
    },
  }) : undefined;
  const input = ui || createInterface({ input: process.stdin, output: process.stdout, prompt: 'You › ' });
  const print = ui ? text => ui.append(text) : printPlain;
  const customize = customizationCommands(store, cwd, id, print);
  const signals = ['SIGHUP', 'SIGINT', 'SIGTERM', 'SIGQUIT'];
  function onSignal(signal) {
    // In cooked mode the foreground editor also receives terminal Ctrl-C.
    if (signal !== 'SIGINT' || !ui?.suspended) shutdown();
  }
  for (const signal of signals) process.on(signal, onSignal);
  if (!ui && process.stdin.isTTY) input.on('close', shutdown);
  if (!ui) input.on('SIGINT', interrupt);

  const handoff = handoffCommands({
    cwd, print, input, tmux, findCodex, signal: lifetime.signal,
    conversationGeneration: () => store.conversationGeneration(),
    previewText: ui ? print : text => process.stdout.write(text + '\n'),
    draft: async focus => {
      if (focus.length > 16000) throw Error('Focus may contain up to 16,000 characters.');
      const session = store.getSession(id);
      const request = serializeContext(contextFor(store, session, focus, capture?.watch ? undefined : capture?.text, { handoff: true }));
      turn = new AbortController();
      if (ui) ui.status('Drafting a Codex brief…');
      else print('Echo is drafting a Codex brief…');
      return (await ask(request, cwd, turn.signal)).reply;
    },
  });

  function syncConversations() {
    const current = store.conversationGeneration();
    if (current === generation) return false;
    generation = current;
    turn?.abort();
    voice?.cancel();
    audio.stopPlayback();
    lastReply = capture = failedTurn = undefined;
    watchSummaries.clear();
    handoff.discard();
    store.session(id, 'Echo', cwd);
    ui?.clearConversation();
    return true;
  }

  function reset(confirmation) {
    if (!confirmConversationReset(store, confirmation)) return false;
    syncConversations();
    if (!ui) print('Echo conversations reset.');
    return true;
  }

  function visibleMemories() {
    return [...store.memories(cwd), ...store.memories(cwd, { pending: true })];
  }

  function favoriteSessions() {
    return JSON.parse(store.get('workspaceSessions') || '[]');
  }

  function workspacePresets() {
    return JSON.parse(store.get('workspacePresets') || '[]');
  }

  function tabMode(tab) {
    return tab.codex ? 'codex' : tab.mirror || tab.echo ? 'assistant' : 'shell';
  }

  function openSessionFavorite(favorite, paired = new Set()) {
    const directory = workspaceDirectory(favorite.directory, cwd);
    const existing = workspaceTabs().find(tab => !paired.has(tab.id) && tabMode(tab) === favorite.mode
      && tab.directory === directory && (favorite.mode === 'codex'
        ? Boolean(favorite.id && tab.session === favorite.id) : tab.name === favorite.name));
    if (existing) {
      paired.add(existing.id);
      tmux(['select-window', '-t', existing.id]);
      return;
    }
    const args = workspaceTabArgs(favorite.mode, directory);
    args[3] = tmuxArgument(favorite.name);
    if (favorite.mode === 'codex') args.push('resume', ...(favorite.id ? [favorite.id] : []));
    const opened = tmux(['new-window', '-P', '-F', '#{window_id}', '-t', 'echo:', ...args]).trim();
    if (opened) paired.add(opened);
  }

  function sameFavorite(a, b) {
    return a.mode === b.mode && a.directory === b.directory && a.id === b.id;
  }

  function favoritePaths() {
    return JSON.parse(store.get('workspaceFavorites') || '[]');
  }

  function workspaceTabs() {
    const panes = tmux(['list-panes', '-s', '-t', 'echo:', '-F',
      '#{window_id}\t#{window_index}\t#{window_active}\t#{pane_id}\t#{pane_pid}\t#{pane_current_command}\t#{pane_start_command}\t#{window_name}\t#{pane_current_path}']);
    const tabs = new Map();
    for (const line of panes.trimEnd().split('\n')) {
      const [id, index, active, pane, pid, command, start, name, ...directory] = line.split('\t');
      if (!/^@\d+$/.test(id)) continue;
      const mirror = Boolean(process.env.ECHO_DOCK_SOCKET && start.includes(process.env.ECHO_DOCK_SOCKET));
      const native = !mirror && /^\d+$/.test(pid) ? codexProcess(pid) : {};
      const codex = native.detected || command === 'codex' || /^env -u ECHO_CHAT_API_KEY (?:[^ ]*\/)?codex(?: |$)/.test(start);
      if (!tabs.has(id) || codex || (tabs.get(id).mirror && !mirror)) {
        tabs.set(id, { id, index, active: active === '1', pane, name, directory: directory.join('\t'),
          codex, mirror, echo: start.includes('echo-tui _chat'),
          rollout: native.rollout, session: native.id || start.match(/\bcodex resume ([a-f0-9-]{36})(?: |$)/i)?.[1] });
      }
    }
    return [...tabs.values()];
  }

  function codexTabs() {
    const panes = tmux(['list-panes', '-s', '-t', 'echo:',
      '-F', '#{pane_id}\t#{window_index}\t#{pane_current_command}\t#{pane_start_command}\t#{window_name}']);
    return panes.trimEnd().split('\n').flatMap(line => {
      const [pane, index, command, start, ...title] = line.split('\t');
      if (!/^%\d+$/.test(pane) || (command !== 'codex' &&
        !/^env -u ECHO_CHAT_API_KEY (?:[^ ]*\/)?codex(?: |$)/.test(start))) return [];
      return [{ pane, label: index + ' · ' + title.join(' ') }];
    });
  }

  function lastContext() {
    const savedMemories = store.get(`lastMemories:${id}`);
    const savedReferences = store.get(`lastReferences:${id}`);
    const current = new Map(visibleMemories().map(row => [row.id, row]));
    return {
      tracked: Boolean(savedMemories),
      memories: JSON.parse(savedMemories || '[]').map(({ id, scope }) => current.get(id) ?? { scope }),
      references: JSON.parse(savedReferences || '[]').map(reference => ({
        ...reference,
        kind: reference.id && store.isLoreEntry(reference.id) ? 'Lorebook' : 'Reference',
      })),
    };
  }

  function memory(identifier) {
    const matches = visibleMemories().filter(row => identifier && row.id.startsWith(identifier));
    if (matches.length !== 1) throw Error('Supply a unique memory ID from /memory.');
    return matches[0];
  }

  function runSettings(name, value, print) {
    if (customize(name, value, print)) {
      if ((name === 'voice-id' && value) || name === 'persona-activate') {
        prepareWelcome();
        if (interactive) void presence.refreshVoice();
      }
      return true;
    }
    switch (name) {
      case 'theme': {
        if (value) {
          const selected = value.toLowerCase();
          if (!Object.hasOwn(themes, selected)) throw Error(`Choose a theme: ${Object.keys(themes).join(', ')}.`);
          store.set('workspaceTheme', selected);
        }
        print(`Theme: ${savedTheme(key => store.get(key)).name}`);
        break;
      }
      case 'discord':
        if (value) {
          if (!['off', 'work', 'lofi'].includes(value)) throw Error('Choose off, work, or lofi.');
          if (value !== 'off' && !validDiscordId(process.env.ECHO_DISCORD_APPLICATION_ID)) {
            throw Error('Set ECHO_DISCORD_APPLICATION_ID in .env.local and reload Echo first.');
          }
          store.set('discordActivity', value);
          discord?.refresh();
        }
        print(`Discord activity: ${store.get('discordActivity') || 'off'}.`);
        break;
      case 'volume':
        if (value) {
          const percent = parseVoiceVolume(value);
          if (percent === undefined) throw Error(`Enter a volume from 0 to ${maxVoiceVolume}.`);
          store.set('voiceVolume', String(percent));
        }
        print(`Echo voice volume: ${audio.playbackVolume()}%.`);
        break;
      case 'welcome-voice': {
        const enabled = store.get('welcomeVoice') === 'false';
        store.set('welcomeVoice', enabled);
        print(`Startup greeting ${enabled ? 'on' : 'off'}.`);
        if (enabled) prepareWelcome();
        break;
      }
      case 'theme-invert': {
        const inverted = store.get('workspaceThemeInverted') !== 'true';
        store.set('workspaceThemeInverted', inverted);
        print(`Theme colors ${inverted ? 'inverted' : 'restored'}.`);
        break;
      }
      case 'theme-accent':
        if (value) {
          if (value.toLowerCase() !== 'default' && !isAccent(value)) throw Error('Enter a hex color such as #89c5ee, or default.');
          store.set('workspaceAccent', value.toLowerCase() === 'default' ? '' : value);
        }
        print(`Accent: ${store.get('workspaceAccent') || 'preset'}`);
        break;
      case 'remember':
      case 'personal': {
        const saved = store.addMemory(value, { scope: name === 'personal' ? 'personal' : 'project', cwd });
        store.approve(saved);
        print(`Saved ${saved}`);
        break;
      }
      case 'memory': {
        const rows = visibleMemories();
        if (!rows.length) print('No saved or proposed memories.');
        for (const row of rows) {
          print(`${row.id} · ${row.scope} · ${row.state}\n${row.text}`);
        }
        break;
      }
      case 'accept': store.approve(memory(value).id); print('Memory accepted.'); break;
      case 'forget': store.forget(memory(value).id); print('Memory removed.'); break;
      case 'edit': {
        const [, identifier, text] = value.match(/^(\S+)\s+(.+)$/s) || [];
        if (!text) throw Error('Usage: /edit <id> <text>');
        store.editMemory(memory(identifier).id, text);
        print('Memory updated.');
        break;
      }
      default: return false;
    }
    if (name === 'theme' || name.startsWith('theme-')) {
      refreshTheme();
      syncTheme();
    }
    return true;
  }

  async function command(line) {
    const [, name, value = ''] = line.match(/^\/(\S+)(?:\s+(.*))?$/) || [];
    if (runSettings(name, value, print)) {
      if (name === 'identity' || name === 'persona-activate') ui?.refreshOverview();
      return true;
    }
    if (await handoff(name, value)) return true;
    switch (name) {
      case 'settings': print('Open fullscreen Echo to use the Settings panel.'); break;
      case 'workspace': print('Open fullscreen Echo to use the workspace menu.'); break;
      case 'help': if (ui) ui.help(); else print(commands); break;
      case 'welcome-generate':
        await generateWelcome(true);
        print('ElevenLabs greeting saved for the next launch.');
        break;
      case 'quota': print(await presence.quota()); break;
      case 'system': print(systemDetails(systemInfo(cwd))); break;
      case 'reload': {
        const pane = process.env.TMUX_PANE;
        const socketPath = process.env.TMUX?.split(',')[0];
        if (!ui || !socketPath || !/^%\d+$/.test(pane ?? '')) throw Error('Open fullscreen Echo in tmux to reload.');
        if (voice?.active || audio.controller || welcomeJobs.size) throw Error('Finish or stop the current audio activity before reloading.');
        tmux(['source-file', path.join(root, 'workspace.tmux.conf')]);
        const result = spawnSync('tmux', ['-S', socketPath, 'respawn-pane', '-k', '-t', pane, 'echo-tui', '_chat'],
          { encoding: 'utf8' });
        if (result.status !== 0) throw Error(result.stderr?.trim() || 'Echo could not reload.');
        return false;
      }
      case 'clear':
        if (ui) ui.clearDisplay();
        else if (process.stdout.isTTY) process.stdout.write('\x1b[2J\x1b[H');
        break;
      case 'history':
        for (const row of store.getMessages(id).slice(-14)) {
          if (ui) ui.append(row.text, row.role);
          else print(`${row.role === 'user' ? 'You' : 'Echo'} › ${row.text}`);
        }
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
      case 'summary':
        if (value) store.summary(id, value.slice(0, 3000));
        print(store.getSession(id).summary || 'No summary yet.');
        break;
      case 'tabs':
        print(tmux(['list-windows', '-t', 'echo:', '-F', '#{window_index}  #{window_name}  #{pane_current_path}']).trimEnd());
        break;
      case 'watch': print('Open fullscreen Echo to preview a Codex excerpt with Watch.'); break;
      case 'capture':
        if (!/^\d+$/.test(value)) throw Error('Use /tabs to find a tab index.');
        let target = `echo:${value}`;
        const dockSocket = process.env.ECHO_DOCK_SOCKET;
        if (dockSocket) {
          const panes = tmux(['list-panes', '-t', target, '-F', '#{pane_id} #{pane_start_command}']).trim();
          const native = panes.split('\n').find(pane => !pane.includes(dockSocket));
          if (!native) throw Error('Choose a tab with a terminal to capture.');
          [target] = native.split(' ', 1);
        }
        capture = { text: tmux(['capture-pane', '-p', '-t', target, '-S', '-80']).trim().slice(-6000) };
        print('Terminal output attached to the next message.');
        break;
      case 'copy':
        if (!lastReply) throw Error('There is no reply to copy.');
        copyText(lastReply);
        print('Reply copied to the tmux buffer.');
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

  async function submit(line, signal, { retry, attached }) {
    signal.throwIfAborted();
    const started = generation;
    if (!retry) ui?.append(line, 'user');
    if (line.length > 16000) throw Error('Messages may contain up to 16,000 characters.');
    const session = store.getSession(id);
    const compatible = compatibleOptions(provider, key);
    const context = contextFor(store, session, line, attached?.text);
    if (compatible) context.workspaceAccess = false;
    const request = serializeContext(context);
    const response = await ask(request, cwd, signal, compatible, key);
    signal.throwIfAborted();
    if (capture === attached) capture = undefined;
    let pending = 0;
    store.transaction(() => {
      if (store.conversationGeneration() !== started) throw Error('Echo conversations were reset.');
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
      const sent = JSON.parse(request);
      store.set(`lastReferences:${id}`, JSON.stringify(sent.references));
      store.set(`lastMemories:${id}`, JSON.stringify(sent.memories.map(({ id, scope }) => ({ id, scope }))));
    });
    lastReply = response.reply;
    if (syncConversations()) throw Error('Echo conversations were reset.');
    if (ui) {
      ui.append(lastReply, 'assistant');
      ui.status('Ready');
    } else print(`\nEcho › ${lastReply}\n`);
    if (pending) print(`${pending} memory proposal(s) ready to review with /memory.`);
    return lastReply;
  }

  async function submitWithRecovery(entry, signal, retry = false) {
    const previous = failedTurn;
    const started = generation;
    const queued = retry ? previous : { ...entry, attached: capture };
    if (!queued) throw Error('There is no failed message to retry.');
    failedTurn = undefined;
    ui?.recoverTurn(undefined);
    try {
      return await submit(queued.text, signal, { retry, attached: queued.attached });
    } catch (error) {
      if (!signal.aborted && store.conversationGeneration() === started && queued.text.length <= 16000) {
        failedTurn = queued;
        ui?.recoverTurn(queued);
        if (!ui) print('Use /retry to send the message again.');
      }
      throw error;
    }
  }

  if (!ui) {
    print(`Echo · ${cwd}`);
    print('Start a conversation or type /help. Ctrl-b opens workspace shortcuts.');
  }
  let confirmingReset = false;
  const resetPoll = ui && setInterval(() => {
    syncConversations();
    refreshTheme();
  }, 250);
  const dockSocket = process.env.ECHO_DOCK_SOCKET;
  const sharedDock = ui && dockSocket && path.basename(process.env.TMUX?.split(',')[0] || '') === dockSocket;
  const discord = sharedDock ? createDiscordActivity({
    applicationId: process.env.ECHO_DISCORD_APPLICATION_ID,
    mode: () => store.get('discordActivity'),
    visible: () => {
      try { return Boolean(tmux(['list-clients', '-t', 'echo:', '-F', '#{client_name}']).trim()); }
      catch { return false; }
    },
  }) : undefined;
  const favoritePoll = sharedDock &&
    setInterval(() => {
      if (ui.suspended) return;
      try {
        const request = tmux(['show-options', '-qv', '-t', 'echo', '@echo_favorite_request']).trim();
        const match = /^(folder|session):(@\d+)$/.exec(request);
        if (!match) return;
        tmux(['set-option', '-u', '-t', 'echo', '@echo_favorite_request']);
        const tab = workspaceTabs().find(item => item.id === match[2]);
        if (!tab) return;
        const views = tmux(['list-panes', '-s', '-t', 'echo:', '-F', '#{window_id} #{pane_id} #{pane_start_command}'])
          .split('\n').filter(line => line.includes(dockSocket) && line.includes('attach-session'));
        const view = views.find(line => line.startsWith(tab.id + ' ')) ?? views[0];
        if (!view) return;
        const [window, pane] = view.split(' ', 2);
        tmux(['select-window', '-t', window, ';', 'select-pane', '-t', pane]);
        ui.showFavoriteDialog(tab, match[1]);
      } catch { /* The tab or workspace may have closed. */ }
    }, 750).unref();
  const overviewPoll = ui && setInterval(() => ui.refreshOverview(), 15000);
  input.prompt();
  if (ui && welcome && store.get('welcomeVoice') !== 'false') {
    const playbackGeneration = audio.generation;
    const playGreeting = async () => {
      if (!customVoiceConfigured()) return audio.welcome(path.join(root, 'assets', 'welcome.mp3'));
      const recorded = audio.welcomePath(audio.voice());
      if (!existsSync(recorded) && !process.env.ELEVENLABS_API_KEY) return;
      await generateWelcome();
      if (lifetime.signal.aborted || ui.suspended || audio.recording || audio.generation !== playbackGeneration
        || store.get('welcomeVoice') === 'false' || audio.welcomePath(audio.voice()) !== recorded) return;
      await audio.welcome(recorded);
    };
    void playGreeting().catch(() => {
      if (!lifetime.signal.aborted) ui.status('The startup greeting could not play.');
    });
  }
  try {
    for await (const raw of input) {
      const started = generation;
      const line = (ui ? raw.text : raw).trim();
      const retry = Boolean(raw.retry || (!raw.hasTranscript && line === '/retry'));
      try {
        if (syncConversations() && ui) {
          input.prompt();
          continue;
        }
        if (confirmingReset) {
          confirmingReset = false;
          if (!reset(raw)) print('Reset cancelled.');
        } else if (!ui && line === '/reset-conversations') {
          print(resetWarning);
          print(resetInstruction);
          confirmingReset = true;
        } else if (!retry && !raw.hasTranscript && !line.includes('\n') && line.startsWith('/')) {
          if (!await command(line)) break;
        } else if (line || retry) {
          turn = new AbortController();
          if (ui) ui.status('Thinking…');
          else print('Echo is thinking…');
          await submitWithRecovery({ text: line, hasTranscript: raw.hasTranscript }, turn.signal, retry);
          turn = undefined;
          if (store.get('autoVoice') === 'true') await audio.speak(lastReply, { languageCode: null });
        }
      } catch (error) {
        syncConversations();
        if (generation === started) print(error.message);
      } finally {
        turn = undefined;
      }
      input.prompt();
    }
  } finally {
    clearInterval(resetPoll);
    clearInterval(favoritePoll);
    clearInterval(overviewPoll);
    discord?.close();
    if (!ui) input.off('close', shutdown);
    input.close();
    try {
      await voice?.close();
      await Promise.all([audio.close(), presence.close()]);
    } finally {
      for (const signal of signals) process.off(signal, onSignal);
      store.close();
    }
  }
}
