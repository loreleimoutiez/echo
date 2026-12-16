import { execFile, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { droppedPDFs, readChatPDF } from './chat-document.mjs';
import { dockConversations, openDockConversation, reloadDockConversations } from './dock-conversations.mjs';
import { collectDailyRecaps } from './daily-recap.mjs';
import { contextFor, serializeContext } from './assistant-context.mjs';
import { customizationCommands, customizationHelp } from './chat-customization.mjs';
import { handoffCommands, handoffHelp } from './handoff.mjs';
import { createWorkspaceChatUI } from './workspace-chat-ui.mjs';
import { workspaceActions } from './remote-directories.mjs';
import { createSpokenActions } from './spoken-actions.mjs';
import { createWorkspaceVoice } from './workspace-voice.mjs';
import { systemDetails, systemInfo, systemSummary } from './system-info.mjs';
import { chatTabStatusCommands, needsNativeContrast, resolveTheme, savedTheme, themes, tmuxThemeCommands } from './theme.mjs';
import { clearEchoCopyMode, confirmConversationReset, maxVoiceVolume, parseVoiceVolume, resetPhrase, resetWarning, resetInstruction, tmuxArgument, workspaceDirectory, workspaceTabArgs } from './workspace-controls.mjs';
import { codexActivityLabel, readCodexActivity, readCodexPrompt, sendToCodex, codexNeedsInput, createCodexVoice, lastCodexCompletion, lastCodexReply } from './codex-voice.mjs';
import { codexProcess, codexSessionRollouts, savedTabArgs } from './workspace-restore.mjs';
import { prepareWatchSummary, readWatchSummary } from './watch-summary.mjs';
import { copyToDesktop } from './clipboard.mjs';
import { Audio } from './audio.mjs';
import { isOpenRouter, readOpenRouterQuota } from './openrouter-quota.mjs';
import { createDiscordActivity, startDiscordBridge, validDiscordId } from './discord-activity.mjs';
import { createPresence } from './presence.mjs';
import { DEFAULT_IDENTITY, DEFAULT_PROFILE, DEFAULT_VOICE_ID, Store } from './store.mjs';

const execute = promisify(execFile);
const root = fileURLToPath(new URL('../', import.meta.url));
const controls = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
const printPlain = (text = '') => console.log(String(text).replace(controls, ''));
const firstConversationHelp = [
  'Start with “Hi Echo, can you hear me?” and press Enter.',
  'Echo uses Codex by default. If Codex needs a sign-in, choose Workspace → Shell and run codex login.',
  'When you want more, run echo-tui configure voice or echo-tui configure openrouter in a Shell. Choose Workspace → Echo Remote to pair your phone.',
].join('\n\n');

const commands = `/help                  Show chat and workspace shortcuts
/setup                 Show the first conversation guide
/daily                 Choose which Codex tabs to include in Daily
/last-recap            Read the last Daily saved in this chat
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
/memory-mode [auto|review] View or change how new memories are saved
/accept <id>           Activate a proposed memory
/edit <id> <text>      Correct a memory
/forget <id>           Remove a memory
/summary [text]        View or replace the rolling summary
/tabs                  List workspace tabs
/capture <index>       Attach a tab's recent output to your next turn
/attach <pdf path>     Attach text from up to the first 30 PDF pages
/attach-pages <first>-<last> <pdf path> Attach a selected range
/detach-file           Remove the queued PDF
/documents             List saved PDFs for this project
/document-pages <id> <first>-<last> Queue pages from a saved PDF
/forget-document <id> Remove a saved PDF excerpt
/watch                 Share a summary or excerpt from a Codex tab
${handoffHelp}
/retry                 Retry the latest failed message
/copy                  Copy the last Echo reply
/discord [off|work|lofi] Set Discord activity
/volume [0-${maxVoiceVolume}]        View or set Echo's voice volume
/speak                 Play the last Echo reply using ElevenLabs
F7                     Play, pause, or resume voice
F8                     Stop voice playback
F9 / F10               Previous / next Echo conversation
F11                    Choose Codex tabs for Daily
/voice                 Toggle automatic voice playback
/voice-playback        Toggle all Echo voice playback
/codex-chime           Toggle the Codex completion chime
/welcome-voice         Toggle the prerecorded startup greeting
/welcome-generate      Generate and save the ElevenLabs startup greeting
/quota                 Refresh provider usage
/quit                  Close this chat tab if it is not General
/reset-conversations   Clear all Echo conversations after confirmation
/system                Show disk, memory, and available temperatures
/theme [name]          View or select a color theme
/workspace             Open the workspace launcher (F5)
/project-report [focus] Draft a project status report in two AWF steps
/next-steps [focus]      Prepare a handover from this conversation
/codex-report <tab> [focus] Draft from one Codex tab’s latest saved reply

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
const reportWorkflow = path.join(root, 'workflows/project-report.yaml');
const reportRequest = /^\/(project-report|next-steps|codex-report)(?:\s|$)/i;

function projectReportContext(store, session, line, readCodex) {
  const match = reportRequest.exec(line);
  const input = line.slice(match[0].length).trim();
  const mode = match[1].toLowerCase();
  let focus = input;
  let source;
  let history;
  if (mode === 'codex-report') {
    const [, tab, topic = ''] = /^(%?\d+)(?:\s+([\s\S]+))?$/.exec(input) ?? [];
    if (!tab) throw Error('Use /codex-report <tab number> [focus].');
    const saved = readCodex?.(tab);
    if (!saved?.reply) throw Error('This Codex tab has no saved final reply available for a report.');
    source = { kind: 'codex-reply', coverage: 'latest saved final reply', name: saved.name, directory: saved.directory };
    history = [{ role: 'assistant', text: saved.reply.slice(0, 12000).toWellFormed() }];
    focus = topic;
  } else {
    source = { kind: 'echo-conversation', coverage: 'recent completed messages', name: session.title || 'Echo', directory: session.cwd };
    history = store.getMessages(session.id).filter(row => row.status === 'completed').slice(-14)
      .map(({ role, text }) => ({ role, text: text.slice(0, 2200).toWellFormed() }));
    if (!history.length) throw Error('This Echo conversation has no messages yet. Send a message here first.');
  }
  return {
    project: source.directory, source, history, memories: [], references: [], workspaceAccess: false,
    message: (mode === 'next-steps' ? 'Prepare a handover from this excerpt.' : 'Summarize this excerpt.')
      + (focus ? '\nFocus: ' + focus : ''),
  };
}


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

async function ask(request, cwd, signal, compatible, key, sourceWorkflow = workflowPath) {
  const executable = compatible ? undefined : findCodex();
  const storage = mkdtempSync(path.join(tmpdir(), 'echo-awf-'));
  const env = { ...process.env, AWF_AUDIT_LOG: 'off' };
  delete env.ELEVENLABS_API_KEY;
  delete env.ECHO_CHAT_API_KEY;
  delete env.ECHO_OPENROUTER_MANAGEMENT_KEY;
  try {
    let workflow = sourceWorkflow;
    let args = [];
    if (compatible) {
      workflow = path.join(storage, 'assistant.yaml');
      const template = readFileSync(sourceWorkflow, 'utf8');
      // JSON flow mappings are valid YAML and quote both option values.
      const generated = template.replace(/^    provider: codex$/gm, () =>
        '    provider: openai_compatible\n    options: ' + JSON.stringify(compatible))
        .replace(/^    output_format: json$/gm, '    output_format: text');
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
    return sourceWorkflow === reportWorkflow ? { reply: response.reply } : response;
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

function loadChatEnvironment() {
  for (const name of ['.env.local', '.env']) {
    const file = path.join(root, name);
    if (existsSync(file)) process.loadEnvFile(file);
  }
}

function workspaceConversationId(cwd, projectInGeneralDirectory = false) {
  return `workspace-${createHash('sha256').update(projectInGeneralDirectory ? `project:\0${cwd}` : cwd).digest('hex')}`;
}

function saveConversationTurn({ store, cwd, id, generation, line, file, voiceNote, session, context, request, response }) {
  let savedCount = 0;
  let updatedCount = 0;
  let state, userId, source;
  store.transaction(() => {
    if (store.conversationGeneration() !== generation) throw Error('Echo conversations were reset.');
    const summaryUnchanged = store.getSession(id).summary === session.summary;
    userId = store.message(id, 'user', line);
    source = store.message(id, 'assistant', response.reply);
    if (voiceNote) store.saveMessageAudio(userId, voiceNote.type, voiceNote.bytes);
    for (const document of file ? (Array.isArray(file) ? file : [file]) : []) {
      if (!document.pages) continue;
      const documentId = createHash('sha256').update(JSON.stringify([cwd, document.name, document.pages])).digest('hex').slice(0, 12);
      store.saveProjectDocument(cwd, documentId, document, source);
    }

    if (summaryUnchanged && typeof response.summary === 'string') {
      store.summary(id, response.summary.slice(0, 3000));
    }
    state = store.memoryMode() === 'auto' ? 'active' : 'pending';
    for (const proposal of Array.isArray(response.memories) ? response.memories.slice(0, 3) : []) {
      if (!['personal', 'project'].includes(proposal?.scope) || typeof proposal.text !== 'string'
        || !proposal.text.trim() || proposal.text.length > 3000) continue;
      if (proposal.replaces) {
        const target = context.memories.find(memory => memory.id === proposal.replaces && memory.scope === 'project');
        const current = target && store.memory(target.id);
        if (state === 'active' && proposal.scope === 'project' && current?.cwd === cwd
            && current.state === 'active' && current.text === target.text && current.text !== proposal.text.trim()) {
          try {
            store.editMemory(current.id, proposal.text);
            updatedCount++;
          } catch { /* A duplicate or concurrent edit leaves the original memory intact. */ }
        }
        continue;
      }
      const saved = store.saveMemory(proposal.text, { scope: proposal.scope, cwd, state, source });
      if (saved.changed) savedCount++;
    }
    const sent = JSON.parse(request);
    store.set(`lastReferences:${id}`, JSON.stringify(sent.references));
    store.set(`lastMemories:${id}`, JSON.stringify(sent.memories.map(({ id, scope }) => ({ id, scope }))));
  });
  return { savedCount, updatedCount, state, userId, source };
}

export function remoteConversationHistory(cwd, projectInGeneralDirectory = false) {
  loadChatEnvironment();
  const directory = path.resolve(cwd, process.env.ECHO_DATA_DIR || path.join(root, '.data'));
  if (!existsSync(path.join(directory, 'echo.sqlite'))) return [];
  const store = new Store(directory);
  try {
    return store.recentMessages(workspaceConversationId(cwd, projectInGeneralDirectory), 30)
      .map(({ role, text, audioId }) => ({ role, text, ...(audioId ? { audioId } : {}) }));
  } finally {
    store.close();
  }
}

export function remoteConversationAudio(cwd, id, projectInGeneralDirectory = false) {
  loadChatEnvironment();
  const directory = path.resolve(cwd, process.env.ECHO_DATA_DIR || path.join(root, '.data'));
  if (!existsSync(path.join(directory, 'echo.sqlite'))) return;
  const store = new Store(directory);
  try {
    return store.messageAudio(workspaceConversationId(cwd, projectInGeneralDirectory), id);
  } finally {
    store.close();
  }
}

export async function remoteConversation(cwd, line, signal, playVoice = true, voiceNote, navigation, projectInGeneralDirectory = false) {
  loadChatEnvironment();
  const provider = process.env.ECHO_CHAT_PROVIDER ?? 'codex';
  const key = process.env.ECHO_CHAT_API_KEY?.trim() ?? '';
  const store = new Store(path.resolve(cwd, process.env.ECHO_DATA_DIR || path.join(root, '.data')));
  try {
    const id = workspaceConversationId(cwd, projectInGeneralDirectory);
    const generation = store.conversationGeneration();
    const session = store.session(id, 'Echo', cwd);
    const audio = new Audio(store, { english: true });
    if (voiceNote) {
      const ext = { 'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg' }[voiceNote.type];
      line = await audio.transcribeFile(new File([voiceNote.bytes], 'voice.' + ext, { type: voiceNote.type }), null, signal);
      if (line.length > 16000) throw Error('The transcript is too long.');
    }
    const compatible = compatibleOptions(provider, key);
    const report = reportRequest.test(line);
    const context = report ? projectReportContext(store, session, line, navigation?.reportCodex) : contextFor(store, session, line);
    context.workspaceAccess = false;
    if (navigation && !report) {
      context.remoteWorkspace = {
        directory: navigation.directory,
        selected: navigation.tabs.find(tab => tab.pane === navigation.selectedPane)?.name,
        tabs: navigation.tabs.map(({ name, index, kind, state }) => ({ name, index, kind, state })),
      };
    }
    const request = serializeContext(context);
    const response = await ask(request, cwd, signal, compatible, key, report ? reportWorkflow : workflowPath);
    if (report) response.reply = `Source · ${context.source.kind === 'codex-reply' ? 'Codex · ' : ''}${context.source.name} · ${context.project}\n\n${response.reply}`;
    signal.throwIfAborted();
    const action = response.remoteAction;
    if (navigation && workspaceActions.has(action?.kind)) {
      const field = (value, limit) => typeof value === 'string' ? value.trim().slice(0, limit).toWellFormed() : undefined;
      return { reply: response.reply, remoteAction: {
        kind: action.kind, target: field(action.target, 512), message: field(action.message, 4000),
      } };
    }
    const { userId, source } = saveConversationTurn({
      store, cwd, id, generation, line, voiceNote, session, context, request, response,
    });
    const reply = response.reply;
    const note = voiceNote ? { transcript: line, userAudioId: userId } : {};
    if (!playVoice || !audio.voiceEnabled || !process.env.ELEVENLABS_API_KEY) {
      return { reply, playback: playVoice && audio.voiceEnabled, ...note };
    }
    try {
      const speak = reply.slice(0, 10000).toWellFormed();
      const clip = await audio.synthesize(speak, null, signal);
      signal.throwIfAborted();
      if (clip.length) store.saveMessageAudio(source, 'audio/mpeg', clip);
      return { reply, playback: true, ...(clip.length ? { audio: clip.toString('base64'), audioId: source } : {}), ...note };
    } catch (error) {
      signal.throwIfAborted();
      return { reply, playback: true, ...note };
    }
  } finally {
    store.close();
  }
}

export async function chat({ welcome = false, project = false } = {}) {
  loadChatEnvironment();
  const provider = process.env.ECHO_CHAT_PROVIDER ?? 'codex';
  const key = process.env.ECHO_CHAT_API_KEY?.trim() ?? '';
  const managementKey = process.env.ECHO_OPENROUTER_MANAGEMENT_KEY?.trim();
  delete process.env.ECHO_OPENROUTER_MANAGEMENT_KEY;
  delete process.env.ECHO_CHAT_API_KEY;
  const cwd = process.cwd();
  const dockSocket = process.env.ECHO_DOCK_SOCKET;
  const inDock = Boolean(dockSocket && path.basename(process.env.TMUX?.split(',')[0] || '') === dockSocket);
  const dockRun = args => tmux(args, dockSocket);
  const protectedGeneral = inDock && !project;
  const generalCloseMessage = 'General stays open. Close the terminal window to leave the workspace running.';
  const generalDirectory = project && inDock ? dockConversations(dockRun).find(tab => !tab.project)?.directory : undefined;
  const store = new Store(process.env.ECHO_DATA_DIR || path.join(root, '.data'));
  for (const [key, previous, previousDefault] of [
    ['workspacePersona', 'identity', DEFAULT_IDENTITY],
    ['workspaceProfile', 'profile', DEFAULT_PROFILE],
  ]) {
    const saved = store.get(previous);
    if (!store.get(key) && saved && saved !== previousDefault) store.set(key, saved);
  }
  const id = workspaceConversationId(cwd, project && generalDirectory === cwd);
  let generation = store.conversationGeneration();
  store.session(id, 'Echo', cwd);
  const messages = store.getMessages(id);
  let lastReply = messages.findLast(row => row.role === 'assistant')?.text;
  let capture;
  let document;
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
  function requestClose() {
    if (protectedGeneral) ui?.status(generalCloseMessage);
    else shutdown();
  }

  function interrupt() {
    if (voice?.cancel()) return;
    if (turn) turn.abort();
    else if (audio.controller) audio.stopPlayback();
    else requestClose();
  }
  const audio = new Audio(store, {
    english: interactive,
    onPlayback: active => ui?.playback(active),
    onPlaybackState: () => ui?.refreshPlaybackControls(),
  });

  function voiceButton(action) {
    if (action === 'stop') {
      if (!voice?.cancel()) audio.stopPlayback();
    } else if (action === 'pause') {
      audio.pausePlayback();
    } else if (action === 'resume') {
      audio.resumePlayback();
    } else if (lastReply && !voice?.active && !audio.controller) {
      void audio.speak(lastReply, { languageCode: null }).catch(error => print(error.message));
    }
  }
  const presence = createPresence({
    status: project && inDock ? null : undefined,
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
    if (!ui || !audio.voiceEnabled || typeof audio.voice !== 'function' || !process.env.ELEVENLABS_API_KEY
      || !customVoiceConfigured() || store.get('welcomeVoice') === 'false') return;
    void generateWelcome().catch(() => {
      if (!lifetime.signal.aborted) ui.status('Could not generate the ElevenLabs greeting.');
    });
  }

  function syncDockSize() {
    tmux(['run-shell', '-b', 'echo-tui _dock-resize sync']);
  }

  const codexState = tab => readCodexActivity(tmux, tab.pane);

  const sendCodexMessage = (tab, message) => sendToCodex(tmux, tab.pane, message);

  let chatTabs = [];

  let unreadCodex = new Set();
  const codexCompletions = new Map();

  function codexPromptScreen(pane) {
    return tmux(['capture-pane', '-p', '-J', '-t', pane, '-S', '-24']);
  }

  const voiceCodex = process.env.ECHO_TMUX_SOCKET ? createCodexVoice({
    cwd,
    tabs: () => workspaceTabs().filter(tab => tab.codex)
      .map(tab => ({ ...tab, unread: unreadCodex.has(tab.id) })),
    attention: () => workspaceTabs().filter(tab => tab.codex).flatMap(tab => {
      try {
        const kind = codexNeedsInput(codexPromptScreen(tab.pane));
        return kind ? [{ ...tab, kind }] : [];
      } catch {
        return [];
      }
    }),
    focus: tab => tmux(['select-window', '-t', tab.id, ';', 'select-pane', '-t', tab.pane]),
    readPrompt: tab => readCodexPrompt(tmux, tab.pane)?.text,
    favorites: favoritePaths,
    open: directory => tmux(['new-window', '-a', '-P', '-F', '#{window_id}', '-t', 'echo:{end}',
      ...workspaceTabArgs('codex', directory, cwd)]).trim(),
    activity: codexState,
    send: sendCodexMessage,
    read: tab => lastCodexReply(tab.rollout),
    summarize: async (reply, line, signal) => {
      const compatible = compatibleOptions(provider, key);
      const context = contextFor(store, store.getSession(id), line, reply.slice(0, 12000).toWellFormed());
      context.workspaceAccess = !compatible;
      context.mode = 'codex-summary';
      return (await ask(serializeContext(context), cwd, signal, compatible, key)).reply;
    },
  }) : undefined;

  const spokenActions = createSpokenActions({
    run: async (name, value) => {
      const output = [];
      const line = '/' + name + (value ? ' ' + value : '');
      await command(line, message => output.push(message));
      return output.join('\n') || 'Done.';
    },
    workspace: async (phrase, key, signal, confirm) => {
      if (/^(?:end (?:the )?call|stop (?:the )?call|raccroche|termine l.appel)$/.test(key)) {
        return { reply: 'Call ended.', endCall: true };
      }
      if (/^(?:reload echo|recharge echo)$/.test(key)) {
        return confirm('Reload Echo? Unsaved chat drafts will be lost.', () => ({
          reply: 'Reloading Echo.',
          endCall: true,
          afterCall: () => command('/reload'),
        }));
      }
      if (/^(?:reset conversations|reinitialise les conversations)$/.test(key)) {
        return confirm(resetWarning, () => {
          reset(resetPhrase);
          return 'Echo conversations reset.';
        });
      }
      if (/^(?:retry (?:my |the )?(?:last )?message|reessaie mon message|relance mon message)$/.test(key)) {
        return submitWithRecovery(undefined, signal, true);
      }
      const settings = /^(?:open|read|list|ouvre|lis|liste) (?:the |les )?(?:(voice|audio|display|memory|theme|discord|voix|affichage|memoire) )?(?:settings|reglages)(?: (?:de |du |d.|de la |pour )?(voice|audio|display|memory|theme|discord|voix|affichage|memoire))?$/.exec(key);
      if (settings) {
        const section = settings[1] ?? settings[2];
        const sections = {
          voice: 'Voice', voix: 'Voice', audio: 'Voice', display: 'Display', affichage: 'Display',
          memory: 'Memory', memoire: 'Memory', theme: 'Theme', discord: 'Discord activity',
        };
        return ui.describeSettings(sections[section] ?? 'Settings');
      }
      if (/^(?:what did you use|quel contexte as.tu utilise)$/.test(key)) {
        const used = lastContext();
        return [...used.memories.map(item => item.text ?? item.scope),
          ...used.references.map(item => item.title)].join('\n') || 'No context recorded for the last reply.';
      }
      if (/^(?:daily|codex daily|bilan codex)$/.test(key)) {
        if (!process.env.ECHO_TMUX_SOCKET) throw Error('Open the Echo workspace first.');
        return dailyRecap(signal);
      }
      if (/^(?:read (?:your|echo.s) (?:last|latest) reply|relis ta derniere reponse)$/.test(key)) {
        return lastReply || 'There is no reply to read.';
      }
      if (!process.env.ECHO_TMUX_SOCKET) return;
      const tabs = workspaceTabs().filter(tab => !tab.protected);
      if (/^(?:where am i|ou suis.je)$/.test(key)) {
        const active = tabs.find(tab => tab.active);
        return `Echo chat: ${cwd}.${active ? ` Active work tab: ${active.name} in ${active.directory}.` : ''}`;
      }
      if (/^(?:list (?:open )?tabs|what tabs are open|quels onglets sont ouverts|liste les onglets)$/.test(key)) {
        return ['Echo General', ...chatTabs.filter(tab => tab.name !== 'General').map(tab => tab.name),
          ...tabs.map(tab => `${tab.index}: ${tab.name} in ${tab.directory}`)].join('. ');
      }
      const editTab = /^(?:rename tab|renomme l.onglet)\s+(\d+)\s+(?:to|en)\s+(.+)$/i.exec(phrase);
      if (editTab) {
        const tab = tabs.find(item => item.index === editTab[1]);
        if (!tab) return 'That work tab is unavailable.';
        tmux(['rename-window', '-t', tab.id, '--', tmuxArgument(editTab[2].replace(controls, ''))]);
        return `Renamed tab ${tab.index} to ${editTab[2]}.`;
      }
      const outline = /^(?:outline tab|contour de l.onglet)\s+(\d+)\s+(secondary|success|accent|alert|warning|clear)$/.exec(key);
      if (outline) {
        const tab = tabs.find(item => item.index === outline[1]);
        if (!tab) return 'That work tab is unavailable.';
        const colors = { secondary: 'violet', success: 'green', accent: 'blue', alert: 'rose', warning: 'gold' };
        const color = colors[outline[2]];
        tmux(['set-option', color ? '-w' : '-wu', '-t', tab.id, '@echo_tab_outline', ...(color ? [color] : [])]);
        return color ? `Outline set to ${outline[2]} for ${tab.name}.` : `Cleared outline for ${tab.name}.`;
      }
      const move = /^(?:move tab|deplace l.onglet)\s+(\d+)\s+(left|right|gauche|droite)$/.exec(key);
      if (move) {
        const index = tabs.findIndex(item => item.index === move[1]);
        const tab = tabs[index];
        const neighbor = tabs[index + (/^(left|gauche)$/.test(move[2]) ? -1 : 1)];
        if (!tab || !neighbor) return 'There is no work tab to swap in that direction.';
        tmux(['swap-window', '-d', '-s', tab.id, '-t', neighbor.id]);
        return `Moved ${tab.name}.`;
      }
      const activeCodex = () => tabs.find(tab => tab.codex && tab.active);
      if (/^(?:request (?:a )?watch summary|demande un resume watch)$/.test(key)) {
        const tab = activeCodex();
        if (!tab) return 'Select a Codex tab first.';
        const request = prepareWatchSummary();
        if (!sendCodexMessage(tab, request.prompt)) return `${tab.name} is ${codexActivityLabel[codexState(tab)]}. Try again when ready.`;
        request.pasted = true;
        watchSummaries.set(tab.pane, request);
        return `Watch summary requested in ${tab.name}. Ask to read it when Codex has finished.`;
      }
      const watch = /^(read watch summary|attach watch summary|lis le resume watch|joins le resume watch)$/.exec(key);
      if (watch) {
        const tab = activeCodex();
        const request = tab && watchSummaries.get(tab.pane);
        if (!request) return 'Request a Watch summary in the selected Codex tab first.';
        const summary = readWatchSummary(tmux(['capture-pane', '-p', '-J', '-t', tab.pane, '-S', '-120']), request);
        if (!summary) return `No Watch summary is ready. ${tab.name} is ${codexActivityLabel[codexState(tab)]}.`;
        if (/^(attach|joins)/.test(watch[1])) {
          capture = { text: summary, watch: true };
          return 'Watch summary attached to your next message.';
        }
        return summary;
      }
      const resume = /^(?:resume codex|reprends codex)\s+([a-f0-9-]{36})(?:\s+(?:in|dans)\s+(.+))?$/i.exec(phrase);
      if (resume) {
        const directory = workspaceDirectory(resume[2] ?? cwd, cwd);
        openSessionFavorite({ mode: 'codex', directory, name: 'Codex', id: resume[1] });
        return `Resuming Codex in ${directory}.`;
      }
      const favorite = /^(?:save favorite folder|ajoute le dossier aux favoris)\s+(.+)$/i.exec(phrase);
      if (favorite) {
        const directory = workspaceDirectory(favorite[1], cwd);
        store.transaction(() => {
          const existing = favoritePaths();
          if (!existing.includes(directory)) store.set('workspaceFavorites', JSON.stringify([directory, ...existing]));
        });
        return `Favorite folder: ${directory}.`;
      }
      if (/^(?:list favorite folders|liste les dossiers favoris)$/.test(key)) {
        return favoritePaths().join('\n') || 'No favorite folders.';
      }
      const navigate = /^(switch to|open tab|close tab|va sur|ouvre l.onglet|ferme l.onglet)\s+(.+)$/.exec(key);
      if (navigate) {
        const label = navigate[2];
        const matches = tabs.filter(tab => tab.index === label || tab.name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '') === label);
        const chats = chatTabs.filter(tab => tab.name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '') === label);
        if (matches.length + chats.length !== 1) return 'Say a unique tab name or work tab number.';
        const closing = /^(close|ferme)/.test(navigate[1]);
        if (chats.length) {
          const tab = chats[0];
          if (!closing) {
            dockRun(['select-window', '-t', tab.id]);
            syncDockSize();
            return `Selected Echo ${tab.name}.`;
          }
          if (!tab.project) return generalCloseMessage;
          if (tab.active) return 'Switch to another Echo chat before closing this one.';
          return confirm(`Close Echo chat ${tab.name}?`, () => {
            dockRun(['kill-window', '-t', tab.id]);
            syncDockSize();
            return `Closed Echo ${tab.name}.`;
          });
        }
        const tab = matches[0];
        if (!closing) {
          tmux(['select-window', '-t', tab.id, ';', 'select-pane', '-t', tab.pane]);
          return `Selected ${tab.name} in ${tab.directory}.`;
        }
        return confirm(`Close ${tab.name} in ${tab.directory}?`, () => {
          const current = workspaceTabs().find(item => item.id === tab.id && item.pane === tab.pane && !item.protected);
          if (!current) return 'That tab has already closed.';
          if (current.codex && codexState(current) !== 'ready') return `${current.name} is ${codexActivityLabel[codexState(current)]}. It stays open.`;
          tmux(['kill-window', '-t', tab.id]);
          return `Closed ${tab.name}.`;
        });
      }
      const open = /^(?:open|ouvre)\s+(?:a |un )?(shell|terminal|echo chat|chat echo)(?:\s+(?:in|dans)\s+(.+))?$/i.exec(phrase);
      if (open) {
        const folder = open[2];
        const favorites = folder ? favoritePaths().filter(item => path.basename(item).toLowerCase() === folder.toLowerCase()) : [];
        if (favorites.length > 1) return 'Say the full folder path to choose between matching favorites.';
        const directory = workspaceDirectory(favorites[0] ?? folder ?? cwd, cwd);
        if (/echo/i.test(open[1]) && inDock) {
          openDockConversation(dockRun, directory, cwd);
          syncDockSize();
        } else {
          tmux(['new-window', '-a', '-t', 'echo:{end}', ...workspaceTabArgs(/echo/i.test(open[1]) ? 'assistant' : 'shell', directory, cwd)]);
        }
        return `Opened ${open[1]} in ${directory}.`;
      }
    },
  });

  const voice = interactive ? createWorkspaceVoice({
    audio,
    status: value => ui.voiceStatus(value),
    insert: value => ui.insertTranscript(value),
    submit: async (line, signal) => {
      syncConversations();
      let spoken;
      try {
        spoken = voiceCodex?.pending ? await voiceCodex.handle(line, signal) : await spokenActions.handle(line, signal);
        if (spoken === undefined) spoken = await voiceCodex?.handle(line, signal);
      } catch (error) {
        signal.throwIfAborted();
        spoken = error.message;
      }
      if (spoken === undefined) return submitWithRecovery({ text: line, hasTranscript: true }, signal);
      ui.append(line, 'user');
      if (typeof spoken !== 'string') return spoken;
      lastReply = spoken;
      ui.append(spoken, 'assistant');
      return spoken;
    },
    onCancel: () => { spokenActions.cancel(); voiceCodex?.cancel(); },
    autoVoice: () => store.get('autoVoice') === 'true',
    report: error => print(error),
  }) : undefined;
  let palette = savedTheme(key => store.get(key));
  function refreshTheme() {
    const updated = savedTheme(key => store.get(key));
    if (JSON.stringify(updated) === JSON.stringify(palette)) return;
    palette = updated;
    syncTheme();
    ui?.refreshTheme();
  }
  function syncTheme() {
    if (!process.env.ECHO_TMUX_SOCKET || !process.env.TMUX_PANE) return;
    for (const socket of [process.env.ECHO_TMUX_SOCKET, process.env.ECHO_DOCK_SOCKET].filter(Boolean)) {
      try { tmux(tmuxThemeCommands(palette), socket); } catch { /* The workspace may be closing. */ }
    }
  }
  if (interactive) syncTheme();

  const displayOptions = {
    'display-system': ['showSystemOverview', 'System summary', false],
    'display-quotas': ['showUsageQuotas', 'Usage quotas', false],
    'display-shortcuts': ['showShortcutHints', 'Keyboard shortcuts', true],
    'display-playback': ['showPlaybackControls', 'Voice playback controls', true],
    'display-status': ['showIdleStatus', 'Idle status', false],
  };
  function displayEnabled([key, , fallback]) {
    const value = store.get(key);
    return value === '' ? fallback : value === 'true';
  }

  function visibleQuotas() {
    if (process.env.ECHO_TMUX_SOCKET) {
      try {
        return tmux(['display-message', '-p', '-t', 'echo:',
          '#{@echo_quota}\n#{@echo_openrouter}\n#{@echo_elevenlabs}']).split('\n').filter(Boolean);
      } catch { /* The workspace may be closing. */ }
    }
    return presence.snapshot();
  }
  function copyText(value) {
    const text = value.replace(controls, '');
    const copied = copyToDesktop(text);
    if (process.env.ECHO_TMUX_SOCKET) tmux(['set-buffer', ...(copied ? [] : ['-w']), '--', tmuxArgument(text)]);
    else if (!copied) throw Error('Echo could not access the desktop clipboard.');
    return copied;
  }

  const ui = interactive ? createWorkspaceChatUI({
    cwd, messages, commands: commands + '\n' + voiceHelp, interrupt, shutdown, requestClose, voice,
    copyText,
    playbackState: () => audio.playbackState,
    canPlay: () => Boolean(audio.voiceEnabled && lastReply && !voice?.active && process.env.ELEVENLABS_API_KEY),
    voiceButton,
    dailyRecap: process.env.ECHO_TMUX_SOCKET ? dailyRecap : undefined,
    documentLabel: () => Array.isArray(document) ? `${document.length} files` : document?.name,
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
    tabAction: (action, id) => {
      if (!/^@\d+$/.test(id)) throw Error('Invalid workspace tab.');
      if (action !== 'switch' && workspaceTabs().some(tab => tab.id === id && tab.protected)) {
        throw Error(generalCloseMessage);
      }
      tmux([action === 'switch' ? 'select-window' : 'kill-window', '-t', id]);
    },
    launch: (mode, directory) => {
      if (mode === 'remote-revoke') {
        const result = spawnSync('echo-tui', ['remote', '--revoke'], { encoding: 'utf8' });
        if (result.status !== 0) throw Error(result.stderr?.trim() || 'Unable to revoke Echo Remote access.');
        return;
      }
      if (mode === 'remote') {
        const existing = workspaceTabs().find(tab => tab.remoteSetup);
        if (existing) return tmux(['select-window', '-t', existing.id]);
        return tmux(['new-window', '-a', '-t', 'echo:{end}', '-n', 'Echo Remote',
          'echo-tui remote --tailscale || { printf "\nPress Enter to close. "; read -r ignored; }']);
      }
      if (mode === 'assistant' && inDock) {
        openDockConversation(dockRun, directory, cwd);
        syncDockSize();
      } else tmux(['new-window', '-a', '-t', 'echo:{end}', ...workspaceTabArgs(mode, directory, cwd)]);
    },
    chatTabs: () => chatTabs,
    selectChat: id => {
      try {
        dockRun(['select-window', '-t', id]);
        syncDockSize();
      } catch (error) {
        print(error.message);
      }
    },
    reset,
    theme: () => palette,
    workspaceBackground: Boolean(process.env.ECHO_TMUX_SOCKET && process.env.TMUX_PANE),
    overview: () => {
      const info = systemInfo(cwd);
      return { info, compact: systemSummary(info, true), details: systemDetails(info),
        quotas: visibleQuotas(), display: Object.fromEntries(
          Object.entries(displayOptions).map(([action, option]) => [action, displayEnabled(option)])) };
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
      const state = codexState({ pane });
      if (state !== 'ready') throw Error(`Codex is ${codexActivityLabel[state]}. The Watch request is still available.`);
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
  const prompt = () => {
    if (!input.closed) input.prompt();
  };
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
    lastReply = capture = document = failedTurn = undefined;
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
    if (favorite.mode === 'assistant' && inDock) {
      openDockConversation(dockRun, directory, cwd);
      syncDockSize();
      return;
    }
    const args = savedTabArgs({ ...favorite, directory });
    const opened = tmux(['new-window', '-a', '-P', '-F', '#{window_id}', '-t', 'echo:{end}', ...args]).trim();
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
      '#{window_id}\t#{window_index}\t#{window_active}\t#{pane_id}\t#{pane_pid}\t#{pane_current_command}\t#{pane_start_command}\t#{window_name}\t#{@echo_native_contrast}\t#{pane_current_path}']);
    const tabs = new Map();
    for (const line of panes.trimEnd().split('\n')) {
      const [id, index, active, pane, pid, command, start, name, nativeContrast, ...directory] = line.split('\t');
      if (!/^@\d+$/.test(id)) continue;
      const mirror = Boolean(process.env.ECHO_DOCK_SOCKET && start.includes(process.env.ECHO_DOCK_SOCKET));
      const native = !mirror && /^\d+$/.test(pid) ? codexProcess(pid) : {};
      const codex = native.detected || command === 'codex' || /^(?:env -u ECHO_CHAT_API_KEY )?(?:[^ ]*\/)?codex(?: |$)/.test(start);
      if (!tabs.has(id) || codex || (tabs.get(id).mirror && !mirror)) {
        tabs.set(id, { id, index, active: active === '1', pane, name, nativeContrast, directory: directory.join('\t'),
          codex, mirror, remoteSetup: start.includes('echo-tui remote --tailscale'), protected: mirror && !start.includes('ECHO_DOCK_VIEW=1'), echo: start.includes('echo-tui _chat'),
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

  function refreshNativeContrast(tabs) {
    const alternate = resolveTheme(palette.name, true);
    const style = `bg=${alternate.canvas},fg=${alternate.text}`;
    const fingerprint = style + ',' + alternate.accent;
    for (const { codex, pane, nativeContrast } of tabs) {
      if ((!codex && !nativeContrast) || (codex && nativeContrast === fingerprint)) continue;
      try {
        if (codex && needsNativeContrast(tmux(['capture-pane', '-ep', '-t', pane]), palette.text, alternate.text)) {
          const overrides = { 'window-style': style, 'window-active-style': style, '@echo_native_contrast': fingerprint };
          alternate.ansi.forEach((color, index) => { overrides[`pane-colours[${index}]`] = color; });
          tmux(Object.entries(overrides).flatMap(([option, value]) =>
            ['set-option', '-p', '-t', pane, option, value, ';']).slice(0, -1));
        } else if (nativeContrast) {
          tmux(['window-style', 'window-active-style', 'pane-colours', '@echo_native_contrast']
            .flatMap(option => ['set-option', '-pqu', '-t', pane, option, ';']).slice(0, -1));
        }
      } catch { /* The pane can close while tmux is reading it. */ }
    }
  }

  function refreshCodexAttention() {
    try {
      const rows = tmux(['list-windows', '-t', 'echo:', '-F',
        '#{window_id} #{window_active} #{@echo_codex_waiting} #{@echo_codex_unread} #{@echo_codex_seen_through}']);
      const workspace = workspaceTabs();
      refreshNativeContrast(workspace);
      const tabs = workspace.filter(tab => tab.codex);
      const unread = new Set();
      const tracked = new Set();
      let chime = false;
      const updates = [];
      for (const row of rows.trimEnd().split('\n')) {
        const [id, active, marked, unreadMarked, seenThrough] = row.split(' ');
        if (!/^@\d+$/.test(id)) continue;
        const tab = tabs.find(item => item.id === id);
        let kind;
        try {
          if (tab) kind = codexNeedsInput(codexPromptScreen(tab.pane));
        } catch { /* Continue checking other tabs if this pane just closed. */ }
        const seenAt = Number(seenThrough) || 0;
        // A timestamp records a verified completion independently of rollout discovery.
        const markedAt = /^\d{13}$/.test(unreadMarked ?? '') ? Number(unreadMarked) : 0;
        let unreadAt = active !== '1' && markedAt > seenAt ? markedAt : 0;
        if (tab?.rollout) {
          const key = `${tab.id}:${tab.rollout}`;
          tracked.add(key);
          try {
            const { size, mtimeMs } = statSync(tab.rollout);
            const previous = codexCompletions.get(key);
            const changed = !previous || previous.size !== size || previous.mtimeMs !== mtimeMs;
            const completion = (changed ? lastCodexCompletion(tab.rollout) : undefined) ?? previous?.completion;
            const completedAt = Date.parse(completion?.timestamp);
            const isNew = previous && completion && completion.key !== previous.completion?.key;
            if (isNew && active !== '1' && completedAt > Math.max(seenAt, unreadAt)) {
              unreadAt = completedAt;
              chime = true;
            }
            codexCompletions.set(key, { size, mtimeMs, completion });
          } catch { /* The rollout can disappear when a tab closes. */ }
        }
        if (unreadAt) unread.add(id);
        for (const [option, before, after] of [
          ['@echo_codex_waiting', marked, kind ? '1' : ''],
          ['@echo_codex_unread', unreadMarked, unreadAt ? String(unreadAt) : ''],
        ]) {
          if ((before ?? '') === after) continue;
          if (updates.length) updates.push(';');
          updates.push(...(after ? ['set-option', '-w', '-t', id, option, after]
            : ['set-option', '-wu', '-t', id, option]));
        }
      }
      if (updates.length) tmux(updates);
      unreadCodex = unread;
      for (const key of codexCompletions.keys()) {
        if (!tracked.has(key)) codexCompletions.delete(key);
      }
      if (chime && store.get('codexChime') !== 'false' && audio.voiceEnabled && !voice?.active && !audio.controller
        && tmux(['list-clients', '-t', 'echo:', '-F', '#{client_name}']).trim()) {
        const sound = spawn('ffplay', ['-nodisp', '-autoexit', '-loglevel', 'quiet', '-volume', '20',
          '-f', 'lavfi', 'sine=frequency=587:duration=0.28,afade=t=in:d=0.04,afade=t=out:st=0.08:d=0.2'],
        { stdio: 'ignore' });
        sound.once('error', () => {});
        sound.unref();
      }
    } catch { /* Panes may close between listing and capture. */ }
  }

  async function dailyRecap(signal, onProgress = () => {}, panes) {
    const started = generation;
    const tabs = workspaceTabs().filter(tab => tab.codex);
    const fallback = tabs.find(tab => tab.active) ?? (tabs.length === 1 ? tabs[0] : undefined);
    const targets = panes ? tabs.filter(tab => panes.includes(tab.pane)) : fallback ? [fallback] : [];
    if (!targets.length || (panes && targets.length !== new Set(panes).size)) {
      throw Error('Open Daily and select the Codex tabs you want to include.');
    }
    const date = new Intl.DateTimeFormat('en-CA', { dateStyle: 'long' }).format(new Date());
    const results = await collectDailyRecaps(targets, {
      signal, onProgress, activity: codexState, send: sendCodexMessage,
      read: (tab, request) => readWatchSummary(tmux(['capture-pane', '-p', '-J', '-t', tab.pane, '-S', '-180']), request),
    });
    const updates = results.filter(result => result.summary);
    const unavailable = results.filter(result => !result.summary).map(result => `${result.name} · ${result.status}`);
    if (!updates.length) throw Error('No Daily was received.\n' + unavailable.join('\n'));
    signal.throwIfAborted();
    const text = [
      `Daily · ${date}`,
      ...updates.map(item => `${item.name} · ${item.directory}\n${item.summary}`),
      unavailable.length ? 'Unavailable\n' + unavailable.join('\n') : '',
    ].filter(Boolean).join('\n\n');
    store.transaction(() => {
      if (store.conversationGeneration() !== started) throw Error('Echo conversations were reset.');
      store.message(id, 'assistant', text);
      store.set(`lastDailyRecap:${id}`, text);
    });
    lastReply = text;
    return text;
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
        if (['work', 'lofi'].includes(store.get('discordActivity'))) {
          print(discord?.status() ?? 'Discord RPC status is available in General.');
        }
        break;
      case 'discord-issues': {
        const enabled = value === 'on';
        store.set('discordAssignedIssues', enabled);
        discord?.refresh();
        print(enabled ? 'Discord can display up to five assigned GitHub issue numbers.' : 'Assigned issue numbers are hidden on Discord.');
        break;
      }
      case 'volume':
        if (value) {
          const percent = parseVoiceVolume(value);
          if (percent === undefined) throw Error(`Enter a volume from 0 to ${maxVoiceVolume}.`);
          store.set('voiceVolume', String(percent));
        }
        print(`Echo voice volume: ${audio.playbackVolume()}%.`);
        break;
      case 'display-system':
      case 'display-quotas':
      case 'display-shortcuts':
      case 'display-playback':
      case 'display-status': {
        if (value && !['on', 'off'].includes(value)) throw Error('Choose on or off.');
        const option = displayOptions[name];
        const [key, label] = option;
        const enabled = value ? value === 'on' : !displayEnabled(option);
        store.set(key, enabled);
        ui?.refreshOverview();
        print(`${label} ${enabled ? 'shown' : 'hidden'}.`);
        break;
      }
      case 'codex-chime': {
        if (value && !['on', 'off'].includes(value)) throw Error('Choose on or off.');
        const enabled = value ? value === 'on' : store.get('codexChime') === 'false';
        store.set('codexChime', enabled);
        print(`Codex completion chime ${enabled ? 'on' : 'off'}.`);
        break;
      }
      case 'voice-playback': {
        const enabled = !audio.voiceEnabled;
        store.set('voicePlayback', enabled);
        if (enabled) prepareWelcome();
        else {
          voice?.stopCall();
          if (audio.controller) audio.stopPlayback();
        }
        ui?.refreshPlaybackControls();
        print(`Echo voice playback ${enabled ? 'on' : 'off'}.`);
        break;
      }
      case 'welcome-voice': {
        if (value && !['on', 'off'].includes(value)) throw Error('Choose on or off.');
        const enabled = value ? value === 'on' : store.get('welcomeVoice') === 'false';
        store.set('welcomeVoice', enabled);
        print(`Startup greeting ${enabled ? 'on' : 'off'}.`);
        if (enabled) prepareWelcome();
        break;
      }
      case 'memory-mode':
        if (value) {
          if (!['auto', 'review'].includes(value)) throw Error('Choose auto or review.');
          store.set('memoryMode', value);
        }
        print(store.memoryMode() === 'auto' ? 'New memories are saved automatically.' : 'New memories await your review.');
        break;
      case 'remember':
      case 'personal': {
        const saved = store.saveMemory(value, { scope: name === 'personal' ? 'personal' : 'project', cwd });
        print(saved.changed ? `Saved ${saved.id}` : `Already saved: ${saved.id}`);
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
    if (name === 'theme' || name.startsWith('theme-')) refreshTheme();
    return true;
  }

  async function attachPDF(filename, pages = {}) {
    const generationBefore = generation;
    turn = new AbortController();
    ui?.status('Reading PDF…');
    const files = Array.isArray(filename) ? filename : [filename];
    if (files.length > 5) throw Error('Attach up to five PDFs at once.');
    const options = { ...pages, signal: turn.signal, textLimit: Math.floor(24000 / files.length), includeAllPages: true };
    const attachments = [];
    for (const file of files) attachments.push(await readChatPDF(file, cwd, options));
    turn.signal.throwIfAborted();
    if (store.conversationGeneration() !== generationBefore) throw Error('Echo conversations were reset.');
    document = attachments.length === 1 ? attachments[0] : attachments;
    for (const attachment of attachments) {
      const range = attachment.firstPage === attachment.lastPage
        ? `page ${attachment.firstPage}` : `pages ${attachment.firstPage}–${attachment.lastPage}`;
      print(`Attached ${attachment.name} (${range}${attachment.truncated ? ', text limit reached' : ''}).`);
    }
    print('Type a question to send these excerpts to your chat provider.');
  }

  async function command(line, output = print) {
    const [, name, value = ''] = line.match(/^\/(\S+)(?:\s+(.*))?$/s) || [];
    if (runSettings(name, value, output)) {
      if (name === 'identity' || name === 'persona-activate') ui?.refreshOverview();
      return true;
    }
    if (await handoff(name, value)) return true;
    switch (name) {
      case 'setup':
        output(firstConversationHelp);
        break;
      case 'settings': output('Open fullscreen Echo to use the Settings panel.'); break;
      case 'workspace': output('Open fullscreen Echo to use the workspace menu.'); break;
      case 'help': if (ui) ui.help(); else output(commands); break;
      case 'welcome-generate':
        await generateWelcome(true);
        output('ElevenLabs greeting saved for the next launch.');
        break;
      case 'quota': output(await presence.quota()); break;
      case 'system': output(systemDetails(systemInfo(cwd))); break;
      case 'reload': {
        const pane = process.env.TMUX_PANE;
        const socketPath = process.env.TMUX?.split(',')[0];
        if (!ui || !socketPath || !/^%\d+$/.test(pane ?? '')) throw Error('Open fullscreen Echo in tmux to reload.');
        if (voice?.active || audio.controller || welcomeJobs.size) throw Error('Finish or stop the current audio activity before reloading.');
        clearEchoCopyMode(process.env.ECHO_TMUX_SOCKET, process.env.ECHO_DOCK_SOCKET);
        tmux(['source-file', path.join(root, 'workspace.tmux.conf')]);
        if (inDock) {
          reloadDockConversations(dockRun, pane);
          return false;
        }
        const result = spawnSync('tmux', ['-S', socketPath, 'respawn-pane', '-k', '-t', pane, 'echo-tui', '_chat', ...(project ? ['--project'] : [])],
          { encoding: 'utf8' });
        if (result.status !== 0) throw Error(result.stderr?.trim() || 'Echo could not reload.');
        return false;
      }
      case 'clear':
        if (ui) ui.clearDisplay();
        else if (process.stdout.isTTY) process.stdout.write('\x1b[2J\x1b[H');
        break;
      case 'daily':
      case 'morning-recap':
        if (ui) ui.openWorkspaceTool('recap');
        else output('Open Echo Workspace to choose a Codex tab for Daily.');
        break;
      case 'last-recap':
        output(store.get(`lastDailyRecap:${id}`) || 'There is no saved recap for this chat.');
        break;
      case 'history':
        for (const row of store.getMessages(id).slice(-14)) {
          if (ui) ui.append(row.text, row.role);
          else output(`${row.role === 'user' ? 'You' : 'Echo'} › ${row.text}`);
        }
        break;
      case 'profile':
        if (value) store.set('workspaceProfile', value.slice(0, 4000));
        output(store.get('workspaceProfile') || 'No profile set.');
        break;
      case 'vision':
        if (value) store.saveCard({ id: `vision-${id}`, title: 'Product vision', cwd, text: value });
        output(store.card(`vision-${id}`)?.text || 'No product vision set.');
        break;
      case 'reference': {
        const [title, keywords, ...body] = value.split('|').map(part => part.trim());
        const text = body.join(' | ');
        if (!title || !text) throw Error('Usage: /reference <title> | <keywords> | <text>');
        const prior = store.cards(cwd).find(card => card.cwd === cwd && card.title === title
          && card.id !== `vision-${id}` && !store.isLoreEntry(card.id));
        store.saveCard({ id: prior?.id, title, keywords, text, cwd });
        output('Reference saved.');
        break;
      }
      case 'references':
        for (const card of store.cards(cwd)) {
          if (card.id !== `vision-${id}`) output(`${card.title} [${card.keywords || 'always'}] · ${card.text}`);
        }
        break;
      case 'summary':
        if (value) store.summary(id, value.slice(0, 3000));
        output(store.getSession(id).summary || 'No summary yet.');
        break;
      case 'tabs':
        output(tmux(['list-windows', '-t', 'echo:', '-F', '#{window_index}  #{window_name}  #{pane_current_path}']).trimEnd());
        break;
      case 'watch': output('Open fullscreen Echo to preview a Codex excerpt with Watch.'); break;
      case 'attach':
        await attachPDF(value);
        break;
      case 'attach-pages': {
        const range = /^(\d+)-(\d+)\s+(.+)$/.exec(value);
        if (!range) throw Error('Use /attach-pages <first>-<last> <PDF path>.');
        await attachPDF(range[3], { first: Number(range[1]), last: Number(range[2]) });
        break;
      }
      case 'documents': {
        const files = store.projectDocuments(cwd);
        output(files.length ? files.map(file => `${file.id} · ${file.name} (${file.pageCount} total pages)`).join('\n')
          : 'No PDFs saved for this project.');
        break;
      }
      case 'document-pages': {
        const range = /^([a-f0-9]{12})\s+(\d+)-(\d+)$/i.exec(value);
        if (!range || Number(range[2]) < 1 || Number(range[3]) < Number(range[2]) || Number(range[3]) - Number(range[2]) >= 30) {
          throw Error('Use /document-pages <id> <first>-<last> with up to 30 pages.');
        }
        const saved = store.projectDocuments(cwd).find(file => file.id === range[1]);
        const pages = store.projectDocumentPages(cwd, range[1], Number(range[2]), Number(range[3]));
        if (!saved || !pages.length) throw Error('No text was found in that saved PDF range.');
        const text = pages.map(page => `[Page ${page.page}]\n${page.text}`).join('\n\n');
        const limited = Buffer.from(text).subarray(0, 24000).toString('utf8').replace(/\uFFFD$/, '');
        document = { name: saved.name, firstPage: pages[0].page, lastPage: pages.at(-1).page,
          truncated: limited.length < text.length, text: limited };
        output(`Queued pages from ${saved.name}. Type a question to send this excerpt.`);
        break;
      }
      case 'forget-document':
        output(store.forgetProjectDocument(cwd, value) ? 'Saved PDF excerpt removed.' : 'No saved PDF matches that ID in this project.');
        break;
      case 'detach-file':
        document = undefined;
        if (failedTurn) failedTurn.file = undefined;
        output('PDF attachment removed.');
        break;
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
        output('Terminal output attached to the next message.');
        break;
      case 'copy':
        if (!lastReply) throw Error('There is no reply to copy.');
        output(copyText(lastReply) ? 'Reply copied to the desktop clipboard.' : 'Reply copied to the tmux buffer.');
        break;
      case 'speak':
        if (!audio.voiceEnabled) throw Error('Enable voice playback in Settings → Voice to play replies.');
        if (!lastReply) throw Error('There is no reply to play.');
        await audio.speak(lastReply, { languageCode: null });
        break;
      case 'voice': {
        const enabled = store.get('autoVoice') !== 'true';
        store.set('autoVoice', enabled);
        output(`Automatic voice ${enabled ? 'on' : 'off'}.`);
        break;
      }
      case 'quit':
        if (!protectedGeneral) return false;
        output(generalCloseMessage);
        break;
      default: output('Unknown command. Try /help.');
    }
    return true;
  }

  async function submit(line, signal, { retry, attached, file }) {
    signal.throwIfAborted();
    const started = generation;
    if (!retry) ui?.append(line, 'user');
    if (line.length > 16000) throw Error('Messages may contain up to 16,000 characters.');
    const session = store.getSession(id);
    const compatible = compatibleOptions(provider, key);
    const report = reportRequest.test(line);
    const context = report ? projectReportContext(store, session, line, target => {
      const tab = workspaceTabs().find(item => item.codex && (item.index === target || item.pane === target));
      if (!tab) return;
      const reply = lastCodexReply(tab.rollout) ?? codexSessionRollouts(tab.session).map(lastCodexReply).find(Boolean);
      return { name: tab.name, directory: tab.directory, reply };
    })
      : contextFor(store, session, line, attached?.text);
    if (file) {
      const excerpt = ({ pages, ...metadata }) => metadata;
      context.document = Array.isArray(file) ? file.map(excerpt) : excerpt(file);
    }
    if (compatible) context.workspaceAccess = false;
    const request = serializeContext(context);
    const response = await ask(request, cwd, signal, compatible, key, report ? reportWorkflow : workflowPath);
    if (report) response.reply = `Source · ${context.source.kind === 'codex-reply' ? 'Codex · ' : ''}${context.source.name} · ${context.project}\n\n${response.reply}`;
    signal.throwIfAborted();
    if (!report && capture === attached) capture = undefined;
    if (!report && document === file) document = undefined;
    const { savedCount, updatedCount, state } = saveConversationTurn({
      store, cwd, id, generation: started, line, file, session, context, request, response,
    });
    lastReply = response.reply;
    if (syncConversations()) throw Error('Echo conversations were reset.');
    if (ui) {
      ui.append(lastReply, 'assistant');
      ui.status('Ready');
    } else print(`\nEcho › ${lastReply}\n`);
    if (savedCount) print(state === 'active'
      ? `Saved ${savedCount} new ${savedCount === 1 ? 'memory' : 'memories'}. Use /memory to review.`
      : `${savedCount} memory proposal(s) ready to review with /memory.`);
    if (updatedCount) print(`Updated ${updatedCount} project ${updatedCount === 1 ? 'memory' : 'memories'}.`);
    return lastReply;
  }

  async function submitWithRecovery(entry, signal, retry = false) {
    const previous = failedTurn;
    const started = generation;
    const queued = retry ? previous : { ...entry, ...(!reportRequest.test(entry.text) ? { attached: capture, file: document } : {}) };
    if (!queued) throw Error('There is no failed message to retry.');
    failedTurn = undefined;
    ui?.recoverTurn(undefined);
    try {
      return await submit(queued.text, signal, { retry, attached: queued.attached, file: queued.file });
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
    if (!audio.voiceEnabled) {
      voice?.stopCall();
      if (audio.controller) audio.stopPlayback();
    }
  }, 250);
  const sharedDock = ui && inDock && !project;
  let publishedChatTabs;
  function refreshChatTabs() {
    try {
      const next = dockConversations(dockRun);
      const active = next.find(tab => tab.active);
      if (sharedDock) {
        const signature = JSON.stringify([next, palette]);
        if (signature !== publishedChatTabs) {
          tmux(chatTabStatusCommands(next, palette));
          publishedChatTabs = signature;
        }
      }
      if (active?.pane !== process.env.TMUX_PANE) return;
      if (JSON.stringify(next) !== JSON.stringify(chatTabs)) {
        chatTabs = next;
        ui.refreshPlaybackControls();
      }
    } catch { /* The workspace may be closing. */ }
  }
  if (ui && inDock) refreshChatTabs();
  const chatTabsPoll = ui && inDock && setInterval(refreshChatTabs, 750).unref();
  const discord = sharedDock ? createDiscordActivity({
    applicationId: process.env.ECHO_DISCORD_APPLICATION_ID,
    mode: () => store.get('discordActivity'),
    startBridge: startDiscordBridge,
    shareIssues: () => store.get('discordAssignedIssues') === 'true',
    loadIssues: async signal => {
      const repositories = ['cli', 'tower', 'zpm', 'ztick', 'airlock-vault'];
      const scope = repositories.map(repository => `repo:awf-project/${repository}`).join(' ');
      const query = `query($search: String!) {
        search(type: ISSUE, query: $search, first: 50) {
          nodes {
            ... on Issue {
              number
              linked: closedByPullRequestsReferences(first: 1, includeClosedPrs: true) { totalCount }
              open: closedByPullRequestsReferences(first: 1, includeClosedPrs: false) { totalCount }
            }
          }
        }
      }`;
      const search = `assignee:@me is:issue is:open sort:updated-desc ${scope}`;
      const { stdout } = await execute('gh', ['api', 'graphql', '-f', `query=${query}`, '-f', `search=${search}`],
        { signal, timeout: 10_000 });
      return JSON.parse(stdout).data.search.nodes
        .filter(issue => Number.isInteger(issue?.linked?.totalCount) && issue.linked.totalCount === issue.open?.totalCount)
        .map(issue => issue.number);
    },
    visible: () => {
      try { return Boolean(tmux(['list-clients', '-t', 'echo:', '-F', '#{client_name}']).trim()); }
      catch { return false; }
    },
  }) : undefined;
  const workspaceRequestPoll = ui && inDock &&
    setInterval(() => {
      if (ui.suspended) return;
      try {
        if (dockRun(['display-message', '-p', '-t', process.env.TMUX_PANE, '#{window_active}']).trim() !== '1') return;
        const requests = tmux(['display-message', '-p', '-t', 'echo:',
          '#{@echo_tools_request}\n#{@echo_favorite_request}']).split('\n');
        const tool = /^(watch|recap):(@\d+)$/.exec(requests[0]);
        const favorite = /^(folder|session):(@\d+)$/.exec(requests[1]);
        const match = tool ?? favorite;
        if (!match) return;
        const option = tool ? '@echo_tools_request' : '@echo_favorite_request';
        tmux(['set-option', '-u', '-t', 'echo', option]);
        const views = tmux(['list-panes', '-s', '-t', 'echo:', '-F', '#{window_id} #{pane_id} #{pane_start_command}'])
          .split('\n').filter(line => line.includes(dockSocket) && line.includes('attach-session'));
        const view = views.find(line => line.startsWith(match[2] + ' ')) ?? (favorite ? views[0] : undefined);
        if (!view) return;
        const [window, pane] = view.split(' ', 2);
        tmux(['select-window', '-t', window, ';', 'select-pane', '-t', pane]);
        if (tool) ui.openWorkspaceTool(tool[1]);
        else {
          const tab = workspaceTabs().find(item => item.id === favorite[2]);
          if (tab) ui.showFavoriteDialog(tab, favorite[1]);
        }
      } catch { /* The tab or workspace may have closed. */ }
    }, 750).unref();
  if (sharedDock) refreshCodexAttention();
  const attentionPoll = sharedDock && setInterval(refreshCodexAttention, 1500).unref();
  const overviewPoll = ui && setInterval(() => {
    if (sharedDock) {
      try {
        const expected = `bg=${palette.canvas},fg=${palette.text}`;
        const sockets = [process.env.ECHO_TMUX_SOCKET, dockSocket];
        const styles = ['show-options', '-gwv', 'window-style', ';', 'show-options', '-gwv', 'window-active-style'];
        if (sockets.some(socket => tmux(styles, socket).trim() !== `${expected}\n${expected}`)) syncTheme();
      } catch { /* The workspace may be closing. */ }
    }
    ui.refreshOverview();
  }, 15000);
  if (welcome && !messages.length && store.get('firstConversationGuide') !== 'shown') {
    print(firstConversationHelp);
    store.set('firstConversationGuide', 'shown');
  }
  prompt();
  if (ui && welcome && audio.voiceEnabled && process.env.ECHO_VOICE_AUTOSTART === '1') {
    voice.call(false);
  } else if (ui && welcome && audio.voiceEnabled && store.get('welcomeVoice') !== 'false') {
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
      const files = !retry && !raw.hasTranscript && !/^\/attach(?:-pages)?\s/.test(line) ? droppedPDFs(line) : [];
      try {
        if (syncConversations() && ui) {
          prompt();
          continue;
        }
        if (confirmingReset) {
          confirmingReset = false;
          if (!reset(raw)) print('Reset cancelled.');
        } else if (!ui && line === '/reset-conversations') {
          print(resetWarning);
          print(resetInstruction);
          confirmingReset = true;
        } else if (files.length) {
          await attachPDF(files);
        } else if (!retry && !raw.hasTranscript && !line.includes('\n') && line.startsWith('/') && !reportRequest.test(line)) {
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
      prompt();
    }
  } finally {
    clearInterval(resetPoll);
    clearInterval(workspaceRequestPoll);
    clearInterval(chatTabsPoll);
    clearInterval(overviewPoll);
    clearInterval(attentionPoll);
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
