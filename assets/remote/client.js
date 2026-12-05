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

function accessError(response, result) {
  return response.status === 401
    ? local('Vérifie le code d’accès affiché sur ton ordinateur.', result.error)
    : result.error;
}

async function deviceAccess(method, code) {
  const headers = code ? { Authorization: 'Bearer ' + code } : {};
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
  chatSend.hidden = !text;
  recordNote.hidden = text;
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
  signInStatus.textContent = local('Connexion…', 'Connecting…');
  try {
    await showSessions(generation, false);
    if (https && remember.checked) {
      await deviceAccess('POST', code);
      remembered = await deviceAccess('GET');
      if (!remembered) throw Error(local('Autorise les cookies pour mémoriser cet appareil.',
        'Allow cookies to remember this device.'));
      input.value = '';
    }
    openWorkspace();
  } catch (error) {
    signInStatus.textContent = error.message;
  } finally {
    connect.disabled = false;
  }
}

if (https) {
  document.getElementById('remember-option').hidden = false;
  const revision = pairingRevision;
  void deviceAccess('GET').then(async value => {
    if (!value || revision !== pairingRevision) return;
    remembered = true;
    try {
      await showSessions(generation, false);
      if (revision === pairingRevision) openWorkspace();
    } catch (error) {
      if (revision === pairingRevision) signInStatus.textContent = error.message;
    }
  }).catch(() => {});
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
  document.getElementById('reply-title').textContent = 'Echo';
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

showChat.addEventListener('click', renderChat);

function showReply(text, title) {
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
  for (const button of sessions.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.dataset.pane === pane));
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
  const working = visibleSessions.filter(row => row.state === 'working').length;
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
  const working = rows.filter(row => row.state === 'working').length;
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
    const entry = document.createElement(row.kind === 'codex' ? 'button' : 'div');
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
      : row.kind === 'echo' ? 'Echo' : 'Shell';
    if (needsAttention(row)) {
      entry.className = 'needs-attention';
      mark.textContent = '!';
    }
    if (row.state) indicator.className = row.state;
    if (row.kind === 'codex') {
      entry.type = 'button';
      entry.dataset.pane = row.pane;
      entry.addEventListener('click', () => {
        selectSession(row.pane);
        if (workspace.classList.contains('show-tabs')) {
          setTabsView(false, true);
        }
      });
    } else entry.className = 'tab-label';
    details.append(name, indicator);
    entry.append(mark, details);
    item.append(entry);
    sessions.append(item);
  }
  selectSession(rows.some(row => row.pane === selectedCodex) ? selectedCodex
    : rows.length === 1 ? rows[0].pane : undefined);
  if (focusedPane) Array.from(sessions.querySelectorAll('button'))
    .find(button => button.dataset.pane === focusedPane)?.focus({ preventScroll: true });
}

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

async function draftMessage(message, turn) {
  const target = await findSession('', turn);
  if (turn !== generation) return;
  if (!target) return askForSession(turn);
  const draft = await api('/api/codex/' + target.pane.slice(1) + '/draft', message);
  if (turn !== generation) return;
  setDraft({ ...draft, pane: target.pane });
  const state = labels[draft.state] ?? labels.unavailable;
  announce(local(`Pour ${draft.name}, dossier ${draft.directory}. Message : ${draft.message}. Codex ${state[0]}. Dis confirme ou annule.`,
    `To ${draft.name}, in ${draft.directory}. Message: ${draft.message}. Codex: ${state[1]}. Say confirm or cancel.`), turn, 'Confirm Codex action');
}

async function draftDecision(choice, turn) {
  const target = await findSession('', turn);
  if (turn !== generation) return;
  if (!target) return askForSession(turn);
  const draft = await api('/api/codex/' + target.pane.slice(1) + '/decision', choice, 'choice');
  if (turn !== generation) return;
  if (draft.unsupported) return announce(local('Cette demande doit être traitée dans Codex sur l’ordinateur.',
    'Handle this request in Codex on the computer.'), turn);
  setDraft({ ...draft, pane: target.pane });
  const approve = choice === 'approve-once';
  announce(local(`Pour ${draft.name}, dossier ${draft.directory}. ${draft.prompt}. Décision : ${approve ? 'autoriser une fois' : 'refuser'}. Dis confirme ou annule.`,
    `For ${draft.name}, in ${draft.directory}. ${draft.prompt}. Decision: ${approve ? 'approve once' : 'decline'}. Say confirm or cancel.`), turn, 'Confirm Codex action');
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
      return announce(draft.choice
        ? local(`Décision envoyée à ${result.name}.`, `Decision sent to ${result.name}.`)
        : local(`Message envoyé à ${result.name}.`, `Message sent to ${result.name}.`), turn);
    }
    if (result.changed) {
      setDraft();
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
  setDraft();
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
    const result = await api('/api/codex/' + session.pane.slice(1) + '/prompt');
    if (turn === generation) tell(result.prompt?.text ?? reply);
  }
  if (action.kind === 'draft_message' && action.message) return draftMessage(action.message, turn);
}

async function handle(transcript, turn) {
  const key = commandKey(transcript);
  if (/^(?:stop|end the call|raccroche|arrete)$/.test(key)) return stop();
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
  if (/^(?:approve once|autorise une fois)$/.test(key)) return draftDecision('approve-once', turn);
  if (/^(?:decline approval|refuse l.autorisation)$/.test(key)) return draftDecision('decline', turn);
  const action = /^(select session|use session|choisis la session|selectionne la session|read (?:codex|session)|lis (?:la )?session|read the prompt (?:from|in)|lis la demande de(?: la session)?)\s+(.+)$/.exec(key);
  if (action) {
    const target = await findSession(action[2], turn);
    if (!target) return askForSession(turn);
    if (/^(?:select|use|choisis|selectionne)/.test(action[1])) {
      selectSession(target.pane);
      return announce(local(`Session Codex sélectionnée : ${target.name}.`, `Selected Codex session: ${target.name}.`), turn);
    }
    if (/^(?:read the prompt|lis la demande)/.test(action[1])) {
      const result = await api('/api/codex/' + target.pane.slice(1) + '/prompt');
      if (turn !== generation) return;
      if (result.prompt) selectSession(target.pane);
      return announce(result.prompt ? target.name + '. ' + result.prompt.text
        : local('Cette session n’attend aucune action.', 'That session is not waiting for input.'), turn, target.name);
    }
    return playReply(target.pane, turn);
  }
  const dictate = /^(?:ask codex|tell codex|demande a codex|dis a codex|dicte a codex)\s*[:,]?\s+/.exec(key);
  if (dictate) return draftMessage(transcript.trim().slice(dictate[0].length).trim(), turn);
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
  for (const cup of document.querySelectorAll('.brand img')) cup.src = '/cup.svg?v=' + version;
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
}

async function startNote() {
  if (note || typing || request) return;
  stop();
  const pending = { chunks: [] };
  note = pending;
  recordNote.disabled = true;
  noteActions.hidden = false;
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
  if (!message || typing || request || note) return;
  stop();
  const turn = generation;
  typing = true;
  chatSend.disabled = true;
  chatInput.value = '';
  syncComposer();
  try {
    await chat(message, turn, true);
  } catch (error) {
    if (!chatInput.value) chatInput.value = message;
    syncComposer();
    if (turn === generation) status.textContent = error.message;
  } finally {
    typing = false;
    chatSend.disabled = false;
  }
}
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
