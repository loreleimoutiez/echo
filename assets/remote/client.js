'use strict';

const input = document.getElementById('code');
const language = document.getElementById('language');
const status = document.getElementById('status');
const sessions = document.getElementById('sessions');
const reply = document.getElementById('reply');
const voice = document.getElementById('voice');
const remember = document.getElementById('remember');
const connect = document.getElementById('connect');
const workspace = document.getElementById('workspace');
const pairing = document.getElementById('pairing');
const signInStatus = document.getElementById('sign-in-status');
const readSelected = document.getElementById('read-reply');
let visibleSessions = [];
const forget = document.getElementById('forget');
const https = window.location?.protocol === 'https:';
let remembered = false;
let pairingRevision = 0;
const confirmSend = document.getElementById('confirm-send');
const cancelSend = document.getElementById('cancel-send');
let selectedCodex;
let pendingDraft;
const chatInput = document.getElementById('chat-input');
const chatSend = document.getElementById('chat-send');
const transcript = document.getElementById('transcript');
const messages = document.getElementById('messages');
const showChat = document.getElementById('show-chat');
const messageTarget = document.getElementById('message-target');
const backToGeneral = document.getElementById('back-to-general');
const targetActions = document.getElementById('target-actions');
let activeTarget;
let nativeView = 'overview';
let submittedRequest;
let refreshingRequest = false;
const unsentMessages = new Map();
let workspaceTabs = [];
let chatMessages = [];
let typing = false;
const recordNote = document.getElementById('record-note');
const canRecord = typeof MediaRecorder !== 'undefined' && Boolean(window.navigator?.mediaDevices?.getUserMedia);
const noteActions = document.getElementById('note-actions');
const noteStatus = document.getElementById('note-status');
const noteFinish = document.getElementById('note-finish');
const notePreview = document.getElementById('note-preview');
const noteSend = document.getElementById('note-send');
const toggleTabs = document.getElementById('toggle-tabs');
const searchTabs = document.getElementById('tab-search');
let note;
let notePlayer;
let noteUrl;
const directoryPanel = document.getElementById('directory-panel');
const directoryInput = document.getElementById('directory-path');
const directoryFeedback = document.getElementById('directory-feedback');
const directoryEntries = document.getElementById('directory-entries');
let folder;
let directoryRevision = 0;
const recognitionClass = window.SpeechRecognition ?? window.webkitSpeechRecognition;
const synthesis = window.speechSynthesis;
let listening = false;
let engine;
let generation = 0;
let request;
let playback;
let clipUrl;

const french = () => language.value === 'fr-FR';
const local = (fr, en) => french() ? fr : en;
const labels = {
  ready: ['disponible', 'ready'],
  working: ['travaille', 'working'],
  question: ['attend une réponse', 'waiting for an answer'],
  approval: ['attend une autorisation', 'waiting for approval'],
  attention: ['action requise', 'action required'],
  draft: ['a un brouillon', 'has a draft'],
  unavailable: ['état non détecté', 'status unknown'],
};

const installRemote = document.getElementById('install-remote');
const installHelp = document.getElementById('install-help');
const reportButton = document.getElementById('project-report');
let installOffer;
const inStandalone = () => window.matchMedia?.('(display-mode: standalone)').matches || window.navigator?.standalone;
if (https && !inStandalone()) installRemote.hidden = false;
if (https && window.navigator?.serviceWorker) {
  void window.navigator.serviceWorker.register('/sw.js').catch(() => {});
}
window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installOffer = event;
  installRemote.hidden = false;
});
window.addEventListener('appinstalled', () => {
  installOffer = undefined;
  installRemote.hidden = true;
  installHelp.hidden = true;
});
installRemote.addEventListener('click', async () => {
  installHelp.hidden = true;
  if (installOffer) {
    const offer = installOffer;
    installOffer = undefined;
    try {
      await offer.prompt();
      if ((await offer.userChoice).outcome === 'accepted') installRemote.hidden = true;
      return;
    } catch { /* The browser may only support installing from its menu. */ }
  }
  installHelp.hidden = false;
  installHelp.textContent = local(
    'Dans le navigateur, utilise Partager → Sur l’écran d’accueil sur iPhone, ou Installer l’application dans le menu sur Android.',
    'In your browser, use Share → Add to Home Screen on iPhone, or Install app in the menu on Android.',
  );
});

function accessError(response, result) {
  return response.status === 401
    ? local('Vérifie le code d’accès affiché sur ton ordinateur.', result.error)
    : result.error;
}

async function deviceAccess(method, code, persist) {
  const headers = code ? { Authorization: 'Bearer ' + code } : {};
  if (persist === false) headers['X-Echo-Session-Only'] = '1';
  const response = await fetch('/api/access', { method, headers });
  const result = await response.json();
  if (!response.ok) throw Error(accessError(response, result));
  return result.remembered;
}

function setCallButton() {
  const name = listening ? local('Raccrocher', 'End the call') : local('Appeler Echo', 'Call Echo');
  voice.setAttribute('aria-label', name);
  voice.title = name;
}

function syncComposer() {
  const text = Boolean(chatInput.value.trim());
  chatSend.disabled = !text || typing || Boolean(note) || (activeTarget?.kind === 'codex' && Boolean(pendingDraft));
  recordNote.hidden = text || Boolean(note) || activeTarget?.kind === 'codex';
}

function translatePage() {
  document.documentElement.lang = french() ? 'fr' : 'en';
  for (const element of document.querySelectorAll('[data-en], [data-en-label], [data-en-placeholder]')) {
    if (element.dataset.en) element.textContent = french() ? element.dataset.fr : element.dataset.en;
    if (element.dataset.enLabel) element.setAttribute('aria-label', french() ? element.dataset.frLabel : element.dataset.enLabel);
    if (element.dataset.enPlaceholder) element.placeholder = french() ? element.dataset.frPlaceholder : element.dataset.enPlaceholder;
  }
}
if (document.querySelectorAll) {
  for (const element of document.querySelectorAll('[data-en], [data-en-label], [data-en-placeholder]')) {
    if (element.dataset.en) element.dataset.fr = element.textContent;
    if (element.dataset.enLabel) element.dataset.frLabel = element.getAttribute('aria-label');
    if (element.dataset.enPlaceholder) element.dataset.frPlaceholder = element.placeholder;
  }
  language.addEventListener('change', () => {
    translatePage();
    renderTabs();
    renderTarget();
    if (reply.hidden) renderChat();
    setCallButton();
  });
}

async function loadHistory() {
  const turn = generation;
  const history = await api('/api/chat/history', undefined, undefined, true);
  if (turn !== generation) return;
  chatMessages = history;
  renderChat();
}

function openWorkspace() {
  pairing.hidden = true;
  workspace.hidden = false;
  status.textContent = recognitionClass && synthesis
    ? local('Prêt', 'Ready') : local('Micro du navigateur indisponible.', 'Browser voice is unavailable.');
  document.getElementById('workspace-title').focus();
  void loadHistory().catch(() => {});
}

function showSignIn(message = '') {
  stop();
  clearNote();
  releaseNotePlayer();
  remembered = false;
  input.value = '';
  selectedCodex = undefined;
  activeTarget = undefined;
  submittedRequest = undefined;
  unsentMessages.clear();
  renderTarget();
  visibleSessions = [];
  workspaceTabs = [];
  document.getElementById('tab-indicator').hidden = true;
  chatMessages = [];
  messages.replaceChildren();
  chatInput.value = '';
  syncComposer();
  sessions.replaceChildren();
  readSelected.disabled = true;
  reply.replaceChildren();
  reply.hidden = true;
  showChat.hidden = true;
  document.getElementById('reply-placeholder').hidden = false;
  document.getElementById('reply-title').textContent = 'Conversation';
  workspace.hidden = true;
  folder = undefined;
  closeDirectory();
  setTabsView(false);
  searchTabs.value = '';
  pairing.hidden = false;
  signInStatus.textContent = message;
  input.focus();
}

const startupLoading = document.getElementById('startup-loading');

function setStartupLoading(active) {
  startupLoading.hidden = !active;
  connect.setAttribute('aria-busy', String(active));
}

async function signIn() {
  const code = input.value.trim();
  if (!code) {
    input.focus();
    signInStatus.textContent = local('Saisis le code d’accès.', 'Enter your access code.');
    return;
  }
  if (connect.disabled) return;
  pairingRevision++;
  connect.disabled = true;
  signInStatus.textContent = '';
  setStartupLoading(true);
  try {
    if (https) {
      await deviceAccess('POST', code, remember.checked);
      remembered = await deviceAccess('GET');
      if (!remembered) throw Error(local('Autorise les cookies pour te connecter.',
        'Allow cookies to sign in.'));
      input.value = '';
    }
    await showSessions(generation, false);
    openWorkspace();
  } catch (error) {
    signInStatus.textContent = error.message;
  } finally {
    connect.disabled = false;
    setStartupLoading(false);
  }
}

if (https) {
  document.getElementById('remember-option').hidden = false;
  const revision = pairingRevision;
  setStartupLoading(true);
  void deviceAccess('GET').then(async value => {
    if (!value || revision !== pairingRevision) return;
    remembered = true;
    try {
      await showSessions(generation, false);
      if (revision === pairingRevision) openWorkspace();
    } catch (error) {
      if (revision === pairingRevision) signInStatus.textContent = error.message;
    }
  }).catch(() => {}).finally(() => {
    if (revision === pairingRevision) setStartupLoading(false);
  });
}

connect.addEventListener('click', signIn);
input.addEventListener('keydown', event => { if (event.key === 'Enter') void signIn(); });
forget.addEventListener('click', async () => {
  pairingRevision++;
  try {
    if (remembered) await deviceAccess('DELETE');
    showSignIn(local('Déconnecté.', 'Signed out.'));
  } catch (error) {
    status.textContent = error.message;
  }
});

async function api(path, message, field = 'message', background = false, clip = false) {
  const code = input.value.trim();
  if (!code && !remembered) throw Error(local('Saisis le code d’accès.', 'Enter your access code.'));
  const controller = new AbortController();
  if (!background) request = controller;
  const headers = code ? { Authorization: 'Bearer ' + code } : {};
  if (activeTarget?.kind === 'echo' && /^\/api\/chat(?:[/?]|$)/.test(path)) {
    headers['X-Echo-Chat-Tab'] = activeTarget.pane;
  }
  if (selectedCodex && /^(?:\/api\/chat(?:\/text)?)(?:\?|$)/.test(path)) headers['X-Echo-Codex-Pane'] = selectedCodex;
  const options = { headers, signal: controller.signal };
  if (field === 'audio') {
    headers['Content-Type'] = message.type;
    options.method = 'POST';
    options.body = message;
  } else if (message !== undefined) {
    headers['Content-Type'] = 'application/json';
    options.method = 'POST';
    options.body = JSON.stringify({ [field]: message });
  }
  let response;
  try {
    response = await fetch(path, options);
    if (response.ok && clip) return await response.blob();
  } finally {
    if (request === controller) request = undefined;
  }
  const result = await response.json();
  if (response.status === 401 && !workspace.hidden) showSignIn(accessError(response, result));
  if (!response.ok) throw Error(accessError(response, result));
  return result;
}

function stop() {
  generation++;
  setDraft();
  listening = false;
  engine?.abort();
  engine = undefined;
  request?.abort();
  request = undefined;
  releaseClip();
  releaseNotePlayer();
  synthesis?.cancel();
  voice.setAttribute('aria-pressed', 'false');
  setCallButton();
  status.textContent = local('Audio arrêté.', 'Audio stopped.');
}

function releaseNotePlayer() {
  notePlayer?.pause();
  notePlayer?.removeAttribute('src');
  notePlayer?.remove?.();
  notePlayer = undefined;
  if (noteUrl) URL.revokeObjectURL(noteUrl);
  noteUrl = undefined;
}

function playRecording(blob, anchor) {
  releaseNotePlayer();
  noteUrl = URL.createObjectURL(blob);
  notePlayer = document.createElement('audio');
  notePlayer.src = noteUrl;
  notePlayer.controls = true;
  notePlayer.setAttribute('aria-label', local('Message vocal', 'Voice note'));
  anchor.after(notePlayer);
  void notePlayer.play().catch(() => {});
}

async function replayNote(id, anchor) {
  if (listening) stop();
  const turn = generation;
  try {
    const blob = await api('/api/chat/audio/' + id, undefined, undefined, true, true);
    if (turn === generation && anchor.isConnected) playRecording(blob, anchor);
  } catch (error) {
    if (turn === generation) status.textContent = error.message;
  }
}

function renderChat() {
  clearPromptOptions();
  document.getElementById('reply-title').textContent = activeTarget?.kind === 'echo'
    ? 'Echo · ' + activeTarget.name : 'Echo · General';
  reply.hidden = true;
  showChat.hidden = true;
  messages.hidden = false;
  document.getElementById('reply-placeholder').hidden = chatMessages.length > 0;
  releaseNotePlayer();
  messages.replaceChildren();
  for (const { role, text, audioId } of chatMessages) {
    const item = document.createElement('li');
    const author = document.createElement('strong');
    const body = document.createElement('p');
    author.textContent = role === 'user' ? local('Vous', 'You') : 'Echo';
    if (role === 'user') item.className = 'message user';
    else item.className = 'message';
    body.textContent = text;
    item.append(author);
    if (audioId) {
      const replay = document.createElement('button');
      replay.type = 'button';
      replay.className = 'replay';
      replay.textContent = local('▶ Écouter le vocal', '▶ Play voice note');
      replay.addEventListener('click', () => void replayNote(audioId, replay));
      item.append(replay);
    }
    item.append(body);
    messages.append(item);
  }
  transcript.scrollTop = transcript.scrollHeight;
}

showChat.addEventListener('click', () => {
  if (activeTarget?.kind === 'codex' || activeTarget?.kind === 'shell') void openTarget().catch(reportTargetError);
  else renderChat();
});

function showReply(text, title) {
  clearPromptOptions();
  document.getElementById('reply-title').textContent = title;
  document.getElementById('reply-placeholder').hidden = true;
  reply.hidden = false;
  showChat.hidden = false;
  messages.hidden = true;
  reply.textContent = text;
  document.getElementById('transcript').scrollTop = 0;
}

function announce(text, turn, title, chatAudio = false) {
  if (turn !== generation) return;
  if (title) showReply(text, title);
  status.textContent = title || chatAudio ? local('Lecture…', 'Reading…') : text;
  if (!synthesis) return;
  synthesis.cancel();
  const speech = new SpeechSynthesisUtterance(text);
  speech.lang = language.value;
  speech.onend = () => {
    if (turn !== generation) return;
    if (listening) listen();
    else if (title || chatAudio) status.textContent = local('Prêt', 'Ready');
  };
  speech.onerror = () => {
    if (turn !== generation || !listening) return;
    stop();
    status.textContent = local('Lecture audio indisponible.', 'Audio playback is unavailable.');
  };
  synthesis.speak(speech);
}

function releaseClip() {
  if (playback) {
    playback.onended = playback.onerror = null;
    playback.pause();
    playback.removeAttribute('src');
    playback = undefined;
  }
  if (clipUrl) URL.revokeObjectURL(clipUrl);
  clipUrl = undefined;
}

function appendTurn(message, result) {
  reply.textContent = result.reply;
  chatMessages.push({ role: 'user', text: message, audioId: result.userAudioId },
    { role: 'assistant', text: result.reply, audioId: result.audioId });
  renderChat();
}

async function chat(message, turn, typed = false) {
  status.textContent = local('Echo réfléchit…', 'Echo is thinking…');
  const base = typed ? '/api/chat/text' : '/api/chat';
  const query = folder ? '?' + new URLSearchParams({ directory: folder.directory }) : '';
  const result = await api(base + query, message);
  if (turn !== generation) return;
  if (result.remoteAction) return applyWorkspaceAction(result.remoteAction, result.reply, turn, typed);
  appendTurn(message, result);
  if (typed) {
    status.textContent = local('Prêt', 'Ready');
    return;
  }
  if (!result.playback) {
    status.textContent = local('Réponse reçue. Lecture vocale désactivée.', 'Reply received. Voice playback is off.');
    if (listening) listen();
    return;
  }
  if (!result.audio) return announce(result.reply, turn, undefined, true);
  status.textContent = local('Echo parle…', 'Echo is speaking…');
  const bytes = Uint8Array.from(atob(result.audio), character => character.charCodeAt(0));
  clipUrl = URL.createObjectURL(new Blob([bytes], { type: 'audio/mpeg' }));
  playback = new Audio(clipUrl);
  const fallback = () => {
    if (turn !== generation || !playback) return;
    releaseClip();
    announce(result.reply, turn, undefined, true);
  };
  playback.onended = () => {
    releaseClip();
    if (turn !== generation) return;
    if (listening) listen();
    else status.textContent = local('Prêt', 'Ready');
  };
  playback.onerror = fallback;
  await playback.play().catch(fallback);
}

async function playReply(pane, turn) {
  const result = await api('/api/codex/' + pane.slice(1) + '/reply');
  if (turn !== generation) return;
  const text = result.name + '. ' + result.reply + (result.truncated
    ? local(' Fin de l’extrait.', ' End of excerpt.') : '');
  announce(text, turn, result.name);
}

function selectSession(pane) {
  selectedCodex = pane;
  readSelected.disabled = !visibleSessions.some(row => row.pane === pane);
  for (const button of sessions.querySelectorAll('button[data-pane]')) {
    button.setAttribute('aria-pressed', String(button.dataset.pane === (activeTarget?.pane ?? workspaceTabs.find(row => row.kind === 'echo' && row.name === 'General')?.pane)));
  }
}

function setTabsView(expanded, focus = false) {
  if (expanded) closeDirectory();
  workspace.classList.toggle('show-tabs', expanded);
  toggleTabs.setAttribute('aria-expanded', String(expanded));
  updateTabsButton();
  if (focus) (expanded ? document.getElementById('session-title') : toggleTabs).focus();
}

const needsAttention = row => ['question', 'approval', 'attention'].includes(row.state);

function updateTabsButton() {
  const working = workspaceTabs.filter(row => row.state === 'working').length;
  const waiting = visibleSessions.filter(needsAttention).length;
  const expanded = workspace.classList.contains('show-tabs');
  document.getElementById('tabs-label').textContent = expanded ? local('Retour', 'Back') : local('Onglets', 'Tabs');
  toggleTabs.setAttribute('aria-label', expanded ? local('Retour au fil Echo', 'Back to the Echo thread')
    : local(`Onglets, ${working} en cours, ${waiting} en attente`, `Tabs, ${working} working, ${waiting} waiting`));
}

searchTabs.addEventListener('input', renderTabs);

function renderTabs() {
  const tabs = workspaceTabs;
  const rows = visibleSessions;
  const working = tabs.filter(row => row.state === 'working').length;
  const waiting = rows.filter(needsAttention).length;
  const tabIndicator = document.getElementById('tab-indicator');
  tabIndicator.hidden = !(working || waiting);
  tabIndicator.textContent = working + waiting;
  tabIndicator.className = waiting ? 'waiting' : 'working';
  updateTabsButton();
  document.getElementById('tab-summary').textContent = tabs.length
    ? local(`${tabs.length} ouverts · ${working} en cours · ${waiting} en attente`,
      `${tabs.length} open · ${working} working · ${waiting} waiting`) : '';
  const filter = commandKey(searchTabs.value);
  const matching = tabs.filter(row => !filter || commandKey([row.name, row.kind, row.index].join(' ')).includes(filter));
  const focusedPane = sessions.contains(document.activeElement) ? document.activeElement.dataset.pane : undefined;
  sessions.replaceChildren();
  document.getElementById('no-sessions').hidden = tabs.length > 0;
  document.getElementById('no-matches').hidden = matching.length > 0 || !tabs.length;
  for (const row of matching) {
    const item = document.createElement('li');
    const entry = document.createElement('button');
    const mark = document.createElement('span');
    mark.className = 'session-mark ' + row.kind;
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = row.kind === 'codex' ? 'C' : row.kind === 'echo' ? 'E' : '›_';
    const details = document.createElement('span');
    details.className = 'session-details';
    const name = document.createElement('strong');
    const indicator = document.createElement('small');
    name.textContent = row.index === undefined ? row.name : row.index + ' · ' + row.name;
    name.title = row.name;
    indicator.textContent = row.kind === 'codex'
      ? 'Codex · ' + local(...(labels[row.state] ?? labels.unavailable))
      : row.kind === 'echo' ? 'Echo' : 'Shell' + (row.state === 'working'
        ? local(' · commande en cours', ' · command running')
        : row.state === 'ready' ? local(' · prêt', ' · ready') : '');
    if (needsAttention(row)) {
      entry.className = 'needs-attention';
      mark.textContent = '!';
    }
    if (row.state) indicator.className = row.state;
    entry.type = 'button';
    entry.dataset.pane = row.pane;
    entry.addEventListener('click', () => void openTarget(row).catch(reportTargetError));
    details.append(name, indicator);
    entry.append(mark, details);
    item.append(entry);
    sessions.append(item);
  }
  selectSession(rows.some(row => row.pane === selectedCodex) ? selectedCodex : undefined);
  renderTarget();
  if (focusedPane) Array.from(sessions.querySelectorAll('button'))
    .find(button => button.dataset.pane === focusedPane)?.focus({ preventScroll: true });
}

function reportTargetError(error) {
  status.textContent = error.message;
}

function currentNativeTab() {
  return workspaceTabs.find(row => row.pane === activeTarget?.pane);
}

function showNativeOverview() {
  const row = currentNativeTab();
  if (!row) return showReply(local('Onglet indisponible.', 'Tab unavailable.'), activeTarget?.name);
  const description = row.kind === 'shell'
    ? row.state === 'working' ? local('Une commande est en cours.', 'A command is running.')
      : local('Consulte les dernières lignes du terminal ou ouvre une conversation Echo.', 'See the terminal’s recent lines or open an Echo conversation.')
    : local('Écris un message, puis confirme son envoi à cette session.', 'Draft a message, then confirm sending it to this session.');
  showReply([row.directory, description].filter(Boolean).join('\n\n'), row.name);
}

async function showNativePreview(pane, turn) {
  const result = await api('/api/workspace/' + pane.slice(1) + '/preview');
  if (turn !== generation || activeTarget?.pane !== pane || nativeView !== 'preview') return;
  showReply('', result.name);
  const excerpt = document.createElement('pre');
  excerpt.className = 'terminal-excerpt';
  excerpt.textContent = result.text || local('Aucune ligne visible.', 'No visible lines.');
  reply.append(excerpt);
}

async function switchNativeView(view) {
  if (pendingDraft || !activeTarget) return;
  stop();
  const turn = generation;
  const pane = activeTarget.pane;
  nativeView = view;
  renderTarget();
  if (view === 'overview') return showNativeOverview();
  if (view === 'request') return showCodexPrompt(pane, turn);
  if (view === 'reply') return playReply(pane, turn);
  if (view === 'preview') return showNativePreview(pane, turn);
}

function renderTarget() {
  const codex = activeTarget?.kind === 'codex';
  const shell = activeTarget?.kind === 'shell';
  workspace.classList.toggle('shell-view', shell);
  readSelected.hidden = codex || shell;
  reportButton.hidden = codex || shell;
  messageTarget.textContent = (codex ? 'Codex · ' : shell ? 'Shell · ' : 'Echo · ') + (activeTarget?.name ?? 'General');
  backToGeneral.hidden = !activeTarget;
  chatInput.placeholder = codex ? local('Préparer un message pour Codex…', 'Draft a message for Codex…')
    : local('Écrire à Echo…', 'Write to Echo…');
  targetActions.replaceChildren();
  targetActions.hidden = !codex && !shell;
  if (!codex && !shell) return;
  const row = currentNativeTab();
  const add = (label, action, view, unavailable = false) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.disabled = Boolean(pendingDraft) || unavailable;
    if (view && nativeView === view) button.setAttribute('aria-current', 'true');
    button.addEventListener('click', () => void action().catch(reportTargetError));
    targetActions.append(button);
  };
  if (!row) return;
  const view = (label, id, unavailable) => add(label, () => switchNativeView(id), id, unavailable);
  view(codex ? local('Écrire', 'Write') : local('Détails', 'Details'), 'overview');
  if (codex) {
    view(local('Demandes', 'Requests'), 'request');
    view(local('Dernière réponse', 'Last reply'), 'reply');
    add(local('Bilan de cette réponse', 'Report on this reply'), async () => {
      if (typing || note) return;
      const project = workspaceTabs.find(tab => tab.kind === 'echo' && tab.directory === row.directory && tab.directory);
      await openTarget(project);
      prepareReport('/codex-report ' + row.pane + ' ',
        local('Source du bilan : dernière réponse enregistrée de ' + row.name, 'Report source: latest saved reply from ' + row.name));
    });
  }
  view(local('Dernières lignes', 'Recent lines'), 'preview', row.state !== 'ready');
  if (shell) {
    const project = workspaceTabs.find(tab => tab.kind === 'echo' && tab.directory === row.directory && tab.directory);
    add(local('Parler à Echo', 'Talk to Echo'), () => openTarget(project));
  }
}

async function openTarget(row) {
  if (typing || note) {
    status.textContent = local('Termine le message ou le vocal en cours avant de changer de fil.',
      'Finish the current message or recording before switching threads.');
    return;
  }
  unsentMessages.set(activeTarget?.pane ?? 'general', chatInput.value);
  stop();
  activeTarget = row?.kind === 'echo' && !row.directory ? undefined : row;
  nativeView = row?.kind === 'codex' && needsAttention(row) ? 'request' : 'overview';
  selectSession(row?.kind === 'codex' ? row.pane : undefined);
  chatInput.value = unsentMessages.get(activeTarget?.pane ?? 'general') ?? '';
  syncComposer();
  renderTarget();
  setTabsView(false, true);
  chatMessages = [];
  if (row?.kind === 'codex' || row?.kind === 'shell') {
    showNativeOverview();
    if (nativeView === 'request') await showCodexPrompt(row.pane, generation);
  } else {
    renderChat();
    await loadHistory();
  }
}

backToGeneral.addEventListener('click', () => void openTarget().catch(reportTargetError));

async function showSessions(turn, speak = true, background = false) {
  const tabs = await api('/api/workspace', undefined, undefined, background);
  if (turn !== generation) return [];
  const changed = JSON.stringify(workspaceTabs) !== JSON.stringify(tabs);
  workspaceTabs = tabs;
  const rows = visibleSessions = tabs.filter(row => row.kind === 'codex');
  if (changed || !background) renderTabs();
  if (speak) announce(rows.length ? rows.map(row =>
    row.index + '. ' + row.name + ', ' + local(...(labels[row.state] ?? labels.unavailable))).join('. ')
    : local('Aucune session Codex ouverte.', 'No open Codex sessions.'), turn, 'Codex sessions');
  return rows;
}

function launch(action) {
  stop();
  const turn = generation;
  void action(turn).catch(error => announce(error.message, turn));
}

function listen() {
  const turn = generation;
  const current = new recognitionClass();
  engine = current;
  current.lang = language.value;
  current.onresult = event => {
    current.onend = () => {
      if (turn !== generation) return;
      engine = undefined;
      void handle(event.results[0][0].transcript, turn).catch(error => announce(error.message, turn));
    };
  };
  current.onend = () => {
    if (turn !== generation) return;
    stop();
    status.textContent = local('Aucune commande entendue.', 'No command heard.');
  };
  current.onerror = event => {
    if (turn !== generation) return;
    stop();
    status.textContent = 'Microphone: ' + event.error;
  };
  try {
    current.start();
    status.textContent = local('À l’écoute…', 'Listening…');
  } catch {
    stop();
    status.textContent = local('Impossible de démarrer le micro.', 'Could not start the microphone.');
  }
}

const sessionNumbers = [
  'zero un deux trois quatre cinq six sept huit neuf dix'.split(' '),
  'zero one two three four five six seven eight nine ten'.split(' '),
];

const commandKey = text => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/[.!?]+$/, '').trim();

function setDraft(draft) {
  pendingDraft = draft;
  confirmSend.hidden = cancelSend.hidden = !draft;
  syncComposer();
  if (activeTarget) renderTarget();
}

async function findSession(label, turn) {
  const rows = await showSessions(turn, false);
  if (!label) return rows.find(row => row.pane === selectedCodex) ?? (rows.length === 1 ? rows[0] : undefined);
  const number = sessionNumbers[french() ? 0 : 1].indexOf(label);
  const matches = rows.filter(row => row.index === (number >= 0 ? String(number) : label) || commandKey(row.name) === label);
  return matches.length === 1 ? matches[0] : undefined;
}

function askForSession(turn) {
  announce(local('Choisis une session par son nom ou son numéro.', 'Choose a session by name or number.'), turn);
}

async function draftMessage(message, turn, targetPane) {
  const target = targetPane ? { pane: targetPane } : await findSession('', turn);
  if (turn !== generation) return;
  if (!target) return askForSession(turn);
  const draft = await api('/api/codex/' + target.pane.slice(1) + '/draft', message);
  if (turn !== generation) return;
  setDraft({ ...draft, pane: target.pane });
  const state = labels[draft.state] ?? labels.unavailable;
  announce(local(`Pour ${draft.name}, dossier ${draft.directory}. Message : ${draft.message}. Codex ${state[0]}. Dis confirme ou annule.`,
    `To ${draft.name}, in ${draft.directory}. Message: ${draft.message}. Codex: ${state[1]}. Say confirm or cancel.`), turn, 'Confirm Codex action');
}

let offeredPrompt;

function clearPromptOptions() {
  offeredPrompt = undefined;
}

function renderRequestCard({ title, name, directory, request, exactText, options, selection, choose }) {
  const card = document.createElement('article');
  card.className = 'request-card';
  const heading = document.createElement('h3');
  heading.textContent = title;
  const destination = document.createElement('p');
  destination.className = 'request-destination';
  destination.textContent = ['Codex', name, directory].filter(Boolean).join(' · ');
  const body = document.createElement('pre');
  body.className = 'request-body';
  body.textContent = request;
  card.append(heading, destination, body);
  if (selection) {
    const chosen = document.createElement('p');
    chosen.className = 'request-selection';
    chosen.textContent = local('Choix à confirmer', 'Choice to confirm') + ' · ' + selection;
    card.append(chosen);
  }
  if (options?.length) {
    const list = document.createElement('ol');
    list.className = 'decision-options';
    for (const option of options) {
      const row = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      const number = document.createElement('span');
      number.className = 'request-number';
      number.textContent = option.number;
      const label = document.createElement('span');
      label.textContent = option.label;
      button.append(number, label);
      button.addEventListener('click', () => void choose(option.number).catch(reportTargetError));
      row.append(button);
      list.append(row);
    }
    card.append(list);
  } else if (!selection) {
    const hint = document.createElement('p');
    hint.className = 'request-selection';
    hint.textContent = local('Les choix de cette demande ne sont pas vérifiables à distance. Réponds dans Codex.',
      'Echo cannot verify the choices for this request remotely. Respond in Codex.');
    card.append(hint);
  }
  if (exactText && exactText !== request) {
    const disclosure = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = local('Texte complet de Codex', 'Full Codex prompt');
    const full = document.createElement('pre');
    full.className = 'request-body';
    full.textContent = exactText;
    disclosure.append(summary, full);
    card.append(disclosure);
  }
  reply.replaceChildren(card);
}

function requestWithoutChoices(text) {
  const lines = text.split('\n');
  const firstOption = lines.findIndex(line => /^\s*[›❯]?\s*1[.)]\s+/.test(line));
  return firstOption > 0 ? lines.slice(0, firstOption).join('\n').trimEnd() : text;
}

const promptTextKey = text => String(text ?? '').split('\n')
  .map(line => line.trimEnd().replace(/^\s*(?:[›❯]\s*)?(?=\d+[.)]\s)/, '')).join('\n').trim();

function showNativeRequest(prompt, pane, turn, sayAloud) {
  selectSession(pane);
  const title = prompt.kind === 'approval' ? local('Autorisation demandée', 'Approval requested')
    : local('Codex attend une réponse', 'Codex is waiting for an answer');
  if (sayAloud) announce([prompt.name, prompt.directory, prompt.text].filter(Boolean).join('\n'), turn, prompt.name);
  else showReply('', prompt.name);
  offeredPrompt = { pane, ...prompt };
  renderRequestCard({
    title, name: prompt.name, directory: prompt.directory,
    request: prompt.options?.length ? requestWithoutChoices(prompt.text) : prompt.text,
    exactText: prompt.text, options: prompt.options,
    choose: number => choosePromptOption(number, generation),
  });
}

function isSubmittedRequest(pane, prompt) {
  return submittedRequest?.pane === pane && submittedRequest.text === promptTextKey(prompt.text);
}

async function showCodexPrompt(pane, turn) {
  const result = await api('/api/codex/' + pane.slice(1) + '/prompt');
  if (turn !== generation) return;
  const prompt = result.prompt;
  if (!prompt || isSubmittedRequest(pane, prompt)) {
    if (!prompt && submittedRequest?.pane === pane) submittedRequest = undefined;
    const message = local('Aucune nouvelle demande pour le moment.', 'No new request yet.');
    if (activeTarget?.pane === pane && nativeView === 'request') showReply(message, activeTarget.name);
    else announce(message, turn);
    return;
  }
  if (submittedRequest?.pane === pane) submittedRequest = undefined;
  showNativeRequest(prompt, pane, turn, true);
}

function viewingNativeRequests(pane) {
  return activeTarget?.kind === 'codex' && activeTarget.pane === pane && nativeView === 'request'
    && !workspace.hidden && !document.hidden
    && !workspace.classList.contains('show-tabs') && !workspace.classList.contains('show-directory');
}

async function refreshNativeRequest(pane, turn) {
  if (refreshingRequest || pendingDraft || request || !viewingNativeRequests(pane)) return;
  refreshingRequest = true;
  try {
    const { prompt } = await api('/api/codex/' + pane.slice(1) + '/prompt', undefined, undefined, true);
    if (turn !== generation || pendingDraft || request || !viewingNativeRequests(pane)) return;
    if (!prompt) {
      const wasSubmitted = submittedRequest?.pane === pane;
      if (wasSubmitted) submittedRequest = undefined;
      if (wasSubmitted || offeredPrompt?.pane === pane) {
        showReply(local('Aucune demande en attente pour le moment.', 'No request is waiting right now.'), activeTarget.name);
      }
      return;
    }
    if (isSubmittedRequest(pane, prompt)
      || (offeredPrompt?.pane === pane && offeredPrompt.signature === prompt.signature
        && promptTextKey(offeredPrompt.text) === promptTextKey(prompt.text))) return;
    if (submittedRequest?.pane === pane) submittedRequest = undefined;
    showNativeRequest(prompt, pane, turn, listening);
  } finally {
    refreshingRequest = false;
  }
}

async function choosePromptOption(number, turn) {
  const prompt = offeredPrompt;
  if (!prompt?.options?.some(option => option.number === number)) {
    return announce(local('Affiche d’abord la demande et ses choix.', 'Read the request and its choices first.'), turn);
  }
  return draftDecision(number + ':' + prompt.signature, turn, prompt.pane);
}

async function draftDecision(choice, turn, pane) {
  const target = pane ? { pane } : await findSession('', turn);
  if (turn !== generation) return;
  if (!target) return askForSession(turn);
  const draft = await api('/api/codex/' + target.pane.slice(1) + '/decision', choice, 'choice');
  if (turn !== generation) return;
  if (draft.changed) return showCodexPrompt(target.pane, turn);
  if (draft.unsupported) return announce(local('Cette demande doit être traitée dans Codex sur l’ordinateur.',
    'Handle this request in Codex on the computer.'), turn);
  clearPromptOptions();
  setDraft({ ...draft, pane: target.pane });
  const selection = draft.label ?? (choice === 'approve-once'
    ? local('Autoriser une fois', 'Approve once') : local('Refuser', 'Decline'));
  const title = local('Confirmer la décision', 'Confirm decision');
  announce(local(`Pour ${draft.name}, dossier ${draft.directory}. ${draft.prompt}. Décision : ${selection}. Dis confirme ou annule.`,
    `For ${draft.name}, in ${draft.directory}. ${draft.prompt}. Decision: ${selection}. Say confirm or cancel.`), turn, title);
  renderRequestCard({ title, name: draft.name, directory: draft.directory,
    request: requestWithoutChoices(draft.prompt), exactText: draft.prompt, selection });
}

async function submitDraft(turn) {
  const draft = pendingDraft;
  if (!draft || confirmSend.disabled) return;
  confirmSend.disabled = cancelSend.disabled = true;
  try {
    if (draft.launch) {
      await openFolderTab(draft.launch.kind, draft.launch.target, turn);
      if (turn === generation) setDraft();
      return;
    }
    const result = await api('/api/codex/' + draft.pane.slice(1) + '/send', draft.id, 'id');
    if (turn !== generation) return;
    if (result.sent) {
      setDraft();
      const confirmation = draft.choice
        ? local(`Décision envoyée à ${result.name}.`, `Decision sent to ${result.name}.`)
        : local(`Message envoyé à ${result.name}.`, `Message sent to ${result.name}.`);
      if (draft.choice && activeTarget?.pane === draft.pane) {
        submittedRequest = { pane: draft.pane, text: promptTextKey(draft.prompt) };
        nativeView = 'request';
        renderTarget();
        showReply(local('Décision envoyée. En attente de la suite…', 'Decision sent. Waiting for the next request…'), result.name);
        announce(confirmation, turn);
        // Codex can leave the old prompt on screen until it handles Enter.
        setTimeout(() => void refreshNativeRequest(draft.pane, turn).catch(() => {}), 250);
        return;
      }
      return announce(confirmation, turn);
    }
    if (result.changed) {
      setDraft();
      if (draft.choice) return showCodexPrompt(draft.pane, turn);
      return announce(local('La session a changé. Choisis-la et dicte à nouveau.', 'The session changed. Select it and dictate again.'), turn);
    }
    const state = labels[result.state] ?? labels.unavailable;
    announce(local(`Codex ${state[0]}. Je garde le message. Confirme à nouveau quand la session est prête.`,
      `Codex is ${state[1]}. The message is still drafted. Confirm again when the session is ready.`), turn);
  } catch {
    if (turn !== generation) return;
    setDraft();
    announce(draft.launch
      ? local('Impossible de vérifier l’ouverture de l’onglet. Actualise les sessions avant de réessayer.',
        'Could not verify the new tab. Refresh the session list before trying again.')
      : local('Envoi non vérifié. Consulte la session avant de dicter à nouveau.',
        'Send not verified. Check the session before dictating again.'), turn);
  } finally {
    confirmSend.disabled = cancelSend.disabled = false;
  }
}

function cancelDraft(turn) {
  const draft = pendingDraft;
  setDraft();
  if (draft?.choice && activeTarget?.pane === draft.pane && nativeView === 'request') {
    void showCodexPrompt(draft.pane, turn).catch(reportTargetError);
  }
  announce(local('Envoi annulé.', 'Send cancelled.'), turn);
}

function draftButton(action) {
  const turn = ++generation;
  engine?.abort();
  engine = undefined;
  synthesis?.cancel();
  void action(turn);
}

confirmSend.addEventListener('click', () => draftButton(submitDraft));
cancelSend.addEventListener('click', () => draftButton(cancelDraft));

function closeDirectory() {
  directoryRevision++;
  directoryPanel.hidden = true;
  workspace.classList.remove('show-directory');
}

function resolveFolderName(target) {
  if (!target || target.startsWith('/') || target.startsWith('~')) return target;
  if (!folder) return target;
  const key = commandKey(target);
  const localMatches = folder.entries.filter(entry => entry.kind !== 'file' && commandKey(entry.name) === key);
  if (localMatches.length > 1) throw Error(local('Plusieurs dossiers correspondent.', 'More than one folder matches.'));
  const favorite = folder.roots.filter(item => commandKey(item.split('/').filter(Boolean).at(-1) ?? '') === key);
  if (localMatches.length === 0 && favorite.length === 1) return favorite[0];
  if (localMatches.length === 0 && favorite.length > 1) throw Error(local('Précise le chemin du dossier.', 'Specify the folder path.'));
  if (!localMatches.length) {
    const sessions = workspaceTabs.filter(tab => tab.directory && commandKey(tab.name) === key);
    const locations = [...new Set(sessions.map(tab => tab.directory))];
    if (locations.length === 1) return locations[0];
    if (locations.length > 1) throw Error(local('Plusieurs sessions correspondent.', 'More than one session matches.'));
  }
  return folder.directory.replace(/\/$/, '') + '/' + (localMatches[0]?.name ?? target);
}

function showDirectory() {
  setTabsView(false);
  directoryPanel.hidden = false;
  workspace.classList.add('show-directory');
}

function renderDirectory() {
  directoryInput.value = folder.directory;
  directoryFeedback.textContent = '';
  document.getElementById('directory-up').disabled = !folder.parent;
  document.getElementById('directory-more').hidden = folder.next === null;
  const roots = document.getElementById('directory-roots');
  roots.replaceChildren();
  for (const root of folder.roots) {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = root;
    button.textContent = root === '/' ? '/' : root.split('/').filter(Boolean).at(-1);
    button.addEventListener('click', () => void useDirectory(root));
    roots.append(button);
  }
  directoryEntries.replaceChildren();
  for (const entry of folder.entries) {
    const item = document.createElement('li');
    const label = document.createElement(entry.kind === 'file' ? 'span' : 'button');
    if (entry.kind !== 'file') {
      label.type = 'button';
      label.addEventListener('click', () => void useDirectory(folder.directory.replace(/\/$/, '') + '/' + entry.name));
    }
    label.textContent = (entry.kind === 'directory' ? '+ ' : entry.kind === 'link' ? '↗ ' : '') + entry.name;
    item.append(label);
    directoryEntries.append(item);
  }
}

async function loadDirectory(target, offset = 0, visible = true) {
  const turn = generation;
  const refresh = ++directoryRevision;
  if (visible) showDirectory();
  const query = new URLSearchParams();
  if (target) query.set('path', target);
  if (offset) query.set('offset', offset);
  const result = await api('/api/directories?' + query, undefined, undefined, true);
  if (turn !== generation || refresh !== directoryRevision) return;
  if (offset && folder?.directory === result.directory) result.entries = [...folder.entries, ...result.entries];
  folder = result;
  renderDirectory();
  if (!offset) directoryEntries.scrollTop = 0;
  return folder;
}

async function useDirectory(target, offset = 0) {
  try {
    await loadDirectory(target, offset);
  } catch {
    directoryFeedback.textContent = local('Impossible d’ouvrir ce dossier.', 'Could not open this folder.');
  }
}

async function openFolderTab(kind, target, turn) {
  const result = await api('/api/directories/' + kind, target);
  if (turn !== generation) return;
  if (kind === 'codex') selectedCodex = result.pane;
  closeDirectory();
  announce(local(`Onglet ouvert dans ${result.directory}.`, `Tab opened in ${result.directory}.`), turn);
}

function openDirectoryView() {
  document.getElementById('remote-options').open = false;
  void useDirectory(folder?.directory);
}
document.getElementById('browse-directories').addEventListener('click', openDirectoryView);
document.getElementById('browse-from-tabs').addEventListener('click', openDirectoryView);
document.getElementById('directory-close').addEventListener('click', closeDirectory);
function goToTypedDirectory() {
  try {
    void useDirectory(resolveFolderName(directoryInput.value.trim()));
  } catch (error) {
    directoryFeedback.textContent = error.message;
  }
}
document.getElementById('directory-go').addEventListener('click', goToTypedDirectory);
directoryInput.addEventListener('keydown', event => {
  if (event.key === 'Enter') goToTypedDirectory();
});
document.getElementById('directory-up').addEventListener('click', () => { if (folder?.parent) void useDirectory(folder.parent); });
document.getElementById('directory-more').addEventListener('click', () => {
  if (folder?.next != null) void useDirectory(folder.directory, folder.next);
});
for (const kind of ['shell', 'codex']) {
  document.getElementById('directory-' + kind).addEventListener('click', () => {
    if (folder) void openFolderTab(kind, folder.directory, generation).catch(error => {
      directoryFeedback.textContent = error.message;
    });
  });
}

async function applyWorkspaceAction(action, reply, turn, typed) {
  const tell = message => typed ? (status.textContent = message) : announce(message, turn);
  if (action.kind === 'clarify') return tell(reply);
  if (action.kind === 'list_sessions') {
    await showSessions(turn, !typed);
    if (typed) setTabsView(true);
    return;
  }
  if (action.kind === 'where' && action.target) {
    await showSessions(turn, false);
    const key = commandKey(action.target);
    const matches = workspaceTabs.filter(tab => tab.index === key || commandKey(tab.name) === key);
    if (matches.length !== 1 || !matches[0].directory) return tell(reply);
    return tell(matches[0].name + ' · ' + matches[0].directory);
  }
  if (['where', 'browse', 'up', 'enter', 'open_shell', 'open_codex'].includes(action.kind)) {
    if (!folder) await loadDirectory(undefined, 0, false);
    if (turn !== generation || !folder) return;
    if (action.kind === 'where') return tell(folder.directory);
    if (action.kind === 'up' && !folder.parent) return tell(local('Tu es déjà à la racine.', 'You are already at the root.'));
    const target = action.kind === 'up' ? folder.parent : resolveFolderName(action.target) ?? folder.directory;
    if (action.kind === 'open_shell' || action.kind === 'open_codex') {
      const current = await loadDirectory(target, 0, false);
      if (!current || turn !== generation) return;
      const kind = action.kind === 'open_shell' ? 'shell' : 'codex';
      closeDirectory();
      setDraft({ launch: { kind, target: current.directory } });
      return tell(local(`Ouvrir ${kind} dans ${current.directory} ? Confirme ou annule.`,
        `Open ${kind} in ${current.directory}? Confirm or cancel.`));
    }
    const current = await loadDirectory(target);
    if (!current || turn !== generation) return;
    return tell(local(`${current.directory}. ${current.entries.slice(0, 7).map(entry => entry.name).join(', ') || 'Dossier vide.'}`,
      `${current.directory}. ${current.entries.slice(0, 7).map(entry => entry.name).join(', ') || 'Empty folder.'}`));
  }
  const session = await findSession(action.target ? commandKey(action.target) : '', turn);
  if (turn !== generation) return;
  if (!session) return typed ? tell(reply) : askForSession(turn);
  selectSession(session.pane);
  if (action.kind === 'select_session') return tell(local(`Session sélectionnée : ${session.name}.`, `Selected session: ${session.name}.`));
  if (action.kind === 'read_reply') return playReply(session.pane, turn);
  if (action.kind === 'read_prompt') {
    await showCodexPrompt(session.pane, turn);
  }
  if (action.kind === 'draft_message' && action.message) return draftMessage(action.message, turn);
}

async function handle(transcript, turn) {
  const key = commandKey(transcript);
  if (/^(?:stop|end the call|raccroche|arrete)$/.test(key)) return stop();
  if (/^(?:qui (?:m.attend|a besoin de moi|attend (?:ma reponse|une action|apres moi))|quelles sessions attendent(?: une action)?|who (?:is waiting|needs me)|which sessions need my attention)$/.test(key)) {
    const rows = (await showSessions(turn, false)).filter(needsAttention);
    if (turn !== generation) return;
    if (rows.length === 1) return showCodexPrompt(rows[0].pane, turn);
    return announce(rows.length
      ? rows.map(row => row.name + ', ' + local(...labels[row.state])).join('. ')
      : local('Aucune session Codex ne demande ton attention.', 'No Codex session needs your attention.'), turn);
  }
  if (/^(?:list (?:codex )?sessions|codex status|which sessions are working|liste les sessions|etat de codex|qui travaille)$/.test(key)) {
    return showSessions(turn);
  }
  if (pendingDraft) {
    if (/^(?:cancel(?: that)?|annule(?: ca)?|ne l.envoie pas|finalement non)$/.test(key)) return cancelDraft(turn);
    if (/^(?:confirm(?: that)?|je confirme|confirme|oui[, ]+(?:envoie|ouvre|vas.y)|(?:ok|c.est bon)[, ]+(?:envoie|ouvre)|vas.y[, ]+(?:envoie|ouvre)|go ahead and (?:send|open))$/.test(key)) {
      return submitDraft(turn);
    }
    return announce(local('Un message attend confirmation. Dis confirme ou annule.',
      'A message is awaiting confirmation. Say confirm or cancel.'), turn);
  }
  const launch = /^(open codex|ouvre codex)(?:\s+(?:in|dans)(?:\s+(?:the|le|mon))?(?:\s+(?:project|folder|projet|dossier))?\s+(.+))?$/.exec(key);
  const resume = /^(?:resume codex|reprends codex)\s+(.+)$/.exec(key);
  if (launch && !launch[2] && folder) return applyWorkspaceAction({ kind: 'open_codex' }, '', turn, false);
  if (launch || resume) {
    const result = await api('/api/codex/' + (resume ? 'resume' : 'open'), resume?.[1] ?? launch?.[2] ?? 'general');
    if (turn !== generation) return;
    selectedCodex = result.pane;
    return announce(result.existing
      ? local(`Session déjà ouverte : ${result.name}. Elle est sélectionnée.`, `Session already open: ${result.name}. It is selected.`)
      : local(`Ouverture de Codex : ${result.name}. Tu peux lui dicter une tâche.`, `Opening Codex: ${result.name}. You can dictate a task.`), turn);
  }
  const menuOption = /^(?:(?:choisis|selectionne|prends|je veux|je prends|choose|select)(?: l.option| le choix| option)?|option|choix)\s+(?:numero |number )?(.+?)(?: s.il te plait| please)?$/.exec(key);
  if (menuOption && offeredPrompt) {
    const value = menuOption[1];
    const number = Number(value) || sessionNumbers.map(words => words.indexOf(value)).find(index => index > 0);
    const option = offeredPrompt.options?.find(item => item.number === number || commandKey(item.label) === value);
    if (option) return choosePromptOption(option.number, turn);
  }
  const approvalChoice = /^(?:approve once|allow it this time|autorise (?:une fois|pour cette fois))$/.test(key);
  const refusalChoice = /^(?:decline approval|deny it|refuse(?: l.autorisation)?)$/.test(key);
  if (approvalChoice || refusalChoice) {
    if (offeredPrompt?.kind === 'approval' && offeredPrompt.options?.length) {
      const match = approvalChoice
        ? /^(?:allow(?: — .+)?|approve|yes, proceed(?: \(y\))?|yes, just this once)$/i
        : /^(?:cancel|deny|reject|decline|no)(?:\s*[,—].*)?$/i;
      const options = offeredPrompt.options.filter(item => match.test(item.label));
      if (options.length === 1) return choosePromptOption(options[0].number, turn);
      return announce(local('Indique le numéro du choix que tu veux envoyer.',
        'Say the number of the choice you want to send.'), turn);
    }
    return draftDecision(approvalChoice ? 'approve-once' : 'decline', turn);
  }
  const action = /^(select session|use session|choisis la session|selectionne la session|read (?:codex|session)|lis (?:la )?session|read the prompt (?:from|in)|lis la demande de(?: la session)?)\s+(.+)$/.exec(key);
  if (action) {
    const target = await findSession(action[2], turn);
    if (!target) return askForSession(turn);
    if (/^(?:select|use|choisis|selectionne)/.test(action[1])) {
      selectSession(target.pane);
      return announce(local(`Session Codex sélectionnée : ${target.name}.`, `Selected Codex session: ${target.name}.`), turn);
    }
    if (/^(?:read the prompt|lis la demande)/.test(action[1])) {
      return showCodexPrompt(target.pane, turn);
    }
    return playReply(target.pane, turn);
  }
  const dictate = /^(?:ask codex|tell codex|demande a codex|dis a codex|dicte a codex)\s*[:,]?\s+/.exec(key);
  if (dictate) return draftMessage(transcript.trim().slice(dictate[0].length).trim(), turn);
  if (activeTarget?.kind === 'codex') return draftMessage(transcript.trim(), turn, activeTarget.pane);
  if (activeTarget?.kind === 'shell') return announce(local('Ouvre Parler à Echo depuis cet onglet.',
    'Choose Talk to Echo from this tab.'), turn);
  return chat(transcript.trim(), turn);
}

let currentTheme;
async function refreshAppearance() {
  const response = await fetch('/theme-version');
  if (!response.ok) return;
  const { name } = await response.json();
  if (name === currentTheme) return;
  currentTheme = name;
  const version = Date.now();
  document.getElementById('echo-theme').href = '/theme.css?v=' + version;
}


function clearNote() {
  const pending = note;
  note = undefined;
  if (pending) {
    clearTimeout(pending.timer);
    if (pending.recorder?.state === 'recording') pending.recorder.stop();
    pending.stream?.getTracks().forEach(track => track.stop());
  }
  noteActions.hidden = true;
  recordNote.disabled = !canRecord;
  syncComposer();
}

async function startNote() {
  if (note || typing || request) return;
  stop();
  const pending = { chunks: [] };
  note = pending;
  recordNote.disabled = true;
  noteActions.hidden = false;
  syncComposer();
  noteFinish.hidden = notePreview.hidden = noteSend.hidden = true;
  noteStatus.textContent = local('Ouverture du micro…', 'Opening microphone…');
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    if (note !== pending) {
      stream.getTracks().forEach(track => track.stop());
      return;
    }
    pending.stream = stream;
    const type = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus']
      .find(format => MediaRecorder.isTypeSupported(format));
    if (!type) throw Error(local('Aucun format vocal compatible.', 'No compatible recording format.'));
    const recorder = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 32000 });
    pending.recorder = recorder;
    recorder.ondataavailable = event => { if (event.data.size) pending.chunks.push(event.data); };
    recorder.onerror = () => {
      if (note !== pending) return;
      clearNote();
      status.textContent = local('Impossible d’enregistrer le vocal.', 'Could not record the voice note.');
    };
    recorder.onstop = () => {
      stream.getTracks().forEach(track => track.stop());
      clearTimeout(pending.timer);
      if (note !== pending) return;
      pending.blob = new Blob(pending.chunks, { type: type.split(';')[0] });
      noteFinish.hidden = true;
      if (!pending.blob.size || pending.blob.size > 4 * 1024 * 1024) {
        clearNote();
        status.textContent = local('Vocal vide ou trop long.', 'The recording is empty or too long.');
        return;
      }
      notePreview.hidden = noteSend.hidden = false;
      noteStatus.textContent = local('Vocal prêt à envoyer', 'Voice note ready to send');
    };
    recorder.start(1000);
    pending.timer = setTimeout(() => { if (recorder.state === 'recording') recorder.stop(); }, 90000);
    noteFinish.hidden = false;
    noteStatus.textContent = local('Enregistrement…', 'Recording…');
  } catch {
    if (note !== pending) return;
    clearNote();
    status.textContent = local('Le micro est indisponible ou bloqué.', 'The microphone is unavailable or blocked.');
  }
}

async function sendNote() {
  if (!note?.blob || noteSend.disabled || request) return;
  const pending = note;
  const turn = generation;
  noteSend.disabled = true;
  try {
    releaseNotePlayer();
    noteStatus.textContent = local('Transcription et réponse…', 'Transcribing and waiting for Echo…');
    const result = await api('/api/chat/voice-note', pending.blob, 'audio');
    if (note !== pending || turn !== generation) return;
    clearNote();
    appendTurn(result.transcript, result);
    status.textContent = local('Vocal envoyé.', 'Voice note sent.');
  } catch (error) {
    if (note === pending && turn === generation) noteStatus.textContent = error.message;
  } finally {
    noteSend.disabled = false;
  }
}

recordNote.disabled = !canRecord;
recordNote.addEventListener('click', startNote);
noteFinish.addEventListener('click', () => { if (note?.recorder?.state === 'recording') note.recorder.stop(); });
notePreview.addEventListener('click', () => { if (note?.blob) playRecording(note.blob, notePreview); });
noteSend.addEventListener('click', sendNote);
document.getElementById('note-cancel').addEventListener('click', () => {
  if (noteSend.disabled) return;
  releaseNotePlayer();
  clearNote();
});
toggleTabs.addEventListener('click', () => setTabsView(!workspace.classList.contains('show-tabs'), true));
workspace.addEventListener('keydown', event => {
  if (event.key === 'Escape' && workspace.classList.contains('show-tabs')) {
    event.preventDefault();
    setTabsView(false, true);
  }
});

async function sendText() {
  const message = chatInput.value.trim();
  if (!message || typing || request || note || activeTarget?.kind === 'shell' || (activeTarget?.kind === 'codex' && pendingDraft)) return;
  stop();
  const turn = generation;
  typing = true;
  chatSend.disabled = true;
  chatInput.value = '';
  syncComposer();
  try {
    if (activeTarget?.kind === 'codex') await draftMessage(message, turn, activeTarget.pane);
    else await chat(message, turn, true);
  } catch (error) {
    if (!chatInput.value) chatInput.value = message;
    syncComposer();
    if (turn === generation) status.textContent = error.message;
  } finally {
    typing = false;
    syncComposer();
  }
}
const visualViewport = window.visualViewport;
if (visualViewport) {
  const updateViewport = () => {
    workspace.style.setProperty('--remote-viewport-height',
      visualViewport.scale === 1 ? Math.floor(visualViewport.height) + 'px' : '');
  };
  visualViewport.addEventListener('resize', updateViewport);
  window.addEventListener('resize', updateViewport);
  updateViewport();
}
function prepareReport(command, source) {
  if (chatInput.value.trim()) {
    status.textContent = local('Envoie ou efface ton brouillon avant de préparer un bilan.',
      'Send or clear your draft before preparing a report.');
    return;
  }
  document.getElementById('remote-options').open = false;
  setTabsView(false);
  closeDirectory();
  chatInput.value = command;
  status.textContent = source;
  syncComposer();
  chatInput.focus();
}

reportButton.addEventListener('click', () => {
  if (activeTarget?.kind === 'codex' || activeTarget?.kind === 'shell') return;
  prepareReport('/project-report ', local('Source du bilan : messages récents de ce fil Echo.',
    'Report source: recent messages in this Echo thread.'));
});
chatInput.addEventListener('input', syncComposer);
chatSend.addEventListener('click', sendText);
chatInput.addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    void sendText();
  }
});

const quotaPanel = document.getElementById('quota-panel');
async function loadQuotas() {
  let result;
  try {
    result = await api('/api/quotas', undefined, undefined, true);
  } catch {
    result = {};
  }
  for (const [id, provider] of Object.entries({ codex: 'Codex', openrouter: 'OpenRouter', elevenlabs: 'ElevenLabs' })) {
    const value = result[id]?.slice(provider.length).trim();
    document.getElementById('quota-' + id).textContent = !value || value.includes('unavailable')
      ? local('Non disponible', 'Unavailable')
      : french() ? value.replace(/left/g, 'restants').replace(/account/g, 'compte').replace(/\b(\d+)d\b/g, '$1 j') : value;
  }
}
quotaPanel.addEventListener('toggle', () => { if (quotaPanel.open) void loadQuotas(); });
language.addEventListener('change', () => { if (quotaPanel.open) void loadQuotas(); });

// A second approval can appear without an observable change in the tab inventory.
window.setInterval?.(() => {
  const pane = activeTarget?.pane;
  if (pane && viewingNativeRequests(pane)) {
    void refreshNativeRequest(pane, generation).catch(() => {});
  }
}, 1500);

let pollingTabs = false;
window.setInterval?.(async () => {
  if (workspace.hidden || document.hidden || pollingTabs) return;
  pollingTabs = true;
  try {
    await Promise.all([showSessions(generation, false, true), refreshAppearance(), quotaPanel.open ? loadQuotas() : undefined]);
  } catch { /* The manual refresh reports connection errors. */ }
  finally { pollingTabs = false; }
}, 5000);

document.getElementById('refresh').addEventListener('click', async event => {
  const button = event.currentTarget;
  const turn = generation;
  button.disabled = true;
  try {
    await Promise.all([showSessions(turn, false, true), refreshAppearance()]);
    if (turn === generation && !listening) status.textContent = local('Onglets actualisés.', 'Tabs refreshed.');
  } catch (error) {
    if (turn === generation) status.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});
readSelected.addEventListener('click', () => {
  if (selectedCodex) launch(turn => playReply(selectedCodex, turn));
});
document.getElementById('stop').addEventListener('click', () => {
  document.getElementById('remote-options').open = false;
  stop();
});
if (!recognitionClass || !synthesis) {
  voice.disabled = true;
  status.textContent = local('Micro du navigateur indisponible.', 'Browser voice is unavailable.');
}
voice.addEventListener('click', () => {
  if (listening) return stop();
  if (typing || note) return;
  if (!remembered && !input.value.trim()) return announce(local('Saisis le code d’accès.', 'Enter your access code.'), generation);
  listening = true;
  setCallButton();
  voice.setAttribute('aria-pressed', 'true');
  listen();
});
window.addEventListener('pagehide', () => { stop(); clearNote(); });
