import { activeCards, relevantMemories } from './context.mjs';
import { systemInfo } from './system-info.mjs';

export const defaultPersona = 'Be a warm, candid, curious companion and a pragmatic work partner. Follow my topic and tone, whether we are chatting about everyday life, hobbies, ideas, feelings, humor, or work. Let casual conversation unfold naturally. When we work together, help me think through tradeoffs and challenge assumptions when it helps.';

function localClock() {
  const now = new Date();
  const format = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'full', timeStyle: 'long', hourCycle: 'h23',
  });
  return { iso: now.toISOString(), timeZone: format.resolvedOptions().timeZone, local: format.format(now) };
}

function systemContext(directory, message) {
  const text = message.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const overview = /\b(?:system (?:stats|overview|status|health)|etat (?:du systeme|de (?:mon|la|ma) (?:machine|pc))|infos? (?:systeme|materielles))\b/.test(text);
  const current = /\b(?:disponible|disponibles|reste|restant|restante|libre|available|free|remaining|left|utilis\w*|usage|used|consomm\w*|combien|how much|actuel(?:le)?|current|quantite)\b/.test(text);
  const thermal = /\b(?:temperatures?|chaud\w*|chauff\w*|surchauff\w*|hot|overheat\w*|thermal)\b/.test(text);
  const cpu = /\b(?:cpu|processeur|processor)\b/.test(text);
  const gpu = /\b(?:gpu|carte graphique|graphics card)\b/.test(text);
  const localMachine = /\b(?:pc|machine|ordinateur|computer|systeme|system)\b/.test(text);
  const cpuTemperature = overview || (thermal && (cpu || (!gpu && localMachine)));
  const gpuTemperature = overview || (thermal && gpu);
  const ram = overview || (current && /\b(?:ram|memoire vive|system memory|physical memory)\b/.test(text));
  const disk = overview || (current && /\b(?:disque|disk|ssd|stockage|storage|filesystem)\b/.test(text));
  if (!cpuTemperature && !gpuTemperature && !ram && !disk) return undefined;

  const info = systemInfo(directory);
  return {
    ...(cpuTemperature ? { cpuCelsius: info.cpu ?? null } : {}),
    ...(gpuTemperature ? { gpuCelsius: info.gpu ?? null } : {}),
    ...(ram ? { ramBytes: info.ram } : {}),
    ...(disk ? { projectFilesystemBytes: info.disk ?? null } : {}),
  };
}

function memoryQuestion(message) {
  const text = message.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (/\b(?:pourquoi (?:est-ce que )?tu (?:me )?(?:proposes|conseilles|recommandes|dis)|why (?:did|do) you (?:suggest|recommend|say))\b/.test(text)) {
    return 'previous';
  }
  if (!/\b(?:sais|souviens|retiens|retiens-tu|remember|know|stored|saved)\b/.test(text)) return;
  if (/\b(?:de moi|sur moi|about me)\b/.test(text)) return 'personal';
  if (/\b(?:ce projet|du projet|mon projet|this project|the project)\b/.test(text)) return 'project';
}

export function contextFor(store, session, message, capture, { handoff = false } = {}) {
  const history = store.getMessages(session.id).filter(row => row.status === 'completed').slice(-14);
  const query = handoff ? [message, ...history.filter(row => row.role === 'user').map(row => row.text)].join('\n') : message;
  const system = handoff ? undefined : systemContext(session.cwd, message);
  const recentSources = history.slice(-4).map(row => row.id).filter(Boolean);
  const projectDocuments = handoff ? [] : store.projectDocumentContext?.(session.cwd, message, recentSources) ?? [];

  const memoryScope = handoff ? undefined : memoryQuestion(message);
  const recapRequested = !handoff && /récap|recap|where .*left off|on en (?:est|était)|(?:fait|faire|priorit\w*|planned|next|completed|did we).*?(?:demain|hier|aujourd.hui|tomorrow|yesterday|today)/i.test(message);
  const dailyRecap = recapRequested && store.get(`lastDailyRecap:${session.id}`).slice(0, 12000).toWellFormed();
  const memories = store.memories(session.cwd);
  const cards = store.cards(session.cwd).filter(card => card.id !== `vision-${session.id}`);
  const previousMemories = memoryScope === 'previous' ? JSON.parse(store.get(`lastMemories:${session.id}`) || '[]') : [];
  const previousReferences = memoryScope === 'previous' ? JSON.parse(store.get(`lastReferences:${session.id}`) || '[]') : [];
  const matchingMemories = memoryScope === 'previous' ? memories.filter(row => previousMemories.some(item => item.id === row.id))
    : memoryScope ? memories.filter(row => row.scope === memoryScope).slice(0, 16)
    : relevantMemories(memories, query, 16);
  const matchingReferences = memoryScope === 'previous' ? cards.filter(row => previousReferences.some(item => item.id === row.id))
    : memoryScope === 'project' ? cards.filter(row => row.enabled && row.cwd === session.cwd)
    : activeCards(cards, query);
  return {
    ...(handoff ? { mode: 'handoff' } : { clock: localClock() }),
    ...(system ? { system } : {}),
    ...(projectDocuments.length ? { projectDocuments } : {}),
    ...(memoryScope ? { memoryReview: memoryScope } : {}),
    ...(dailyRecap ? { dailyRecap } : {}),
    persona: (store.get('workspacePersona') || defaultPersona).slice(0, 4000),
    userProfile: store.get('workspaceProfile').slice(0, 4000),
    project: session.cwd,
    productBrief: (store.card(`vision-${session.id}`)?.text || '').slice(0, 8000),
    summary: session.summary.slice(0, 3000),
    memories: matchingMemories
      .map(({ id, scope, text }) => ({ ...(id ? { id } : {}), scope, text: text.slice(0, 800).toWellFormed() })),
    references: matchingReferences
      .slice(0, 4)
      .map(({ id, title, text }) => ({ ...(id ? { id } : {}), title, text: text.slice(0, 1500).toWellFormed() })),
    history: history.map(({ role, text }) => ({ role, text: text.slice(0, 1800) })),
    terminalCapture: capture,
    message,
  };
}

// Leave headroom for the argument prefix and the rendered workflow prompt.
const contextBudget = 100_000;
const contextGuard = 110_000;

export function serializeContext(context) {
  const request = JSON.stringify(context);
  if (Buffer.byteLength(request) <= contextBudget) return request;

  const compact = {
    ...context,
    history: [...context.history],
    references: [...context.references],
    memories: [...context.memories],
  };
  for (const entries of [compact.history, compact.references, compact.memories]) {
    while (entries.length > 0) {
      if (entries === compact.history) entries.shift();
      else entries.pop();
      const payload = JSON.stringify(compact);
      if (Buffer.byteLength(payload) <= contextBudget) return payload;
    }
  }

  compact.terminalCapture = undefined;
  delete compact.dailyRecap;
  delete compact.projectDocuments;
  for (const field of ['summary', 'userProfile', 'productBrief', 'persona', 'project']) {
    if (Buffer.byteLength(JSON.stringify(compact)) <= contextBudget) break;
    const value = compact[field];
    compact[field] = '';
    const available = contextBudget - Buffer.byteLength(JSON.stringify(compact));
    if (available < 0) continue;

    let bytes = 0;
    let end = 0;
    for (const character of value) {
      bytes += Buffer.byteLength(JSON.stringify(character)) - 2;
      if (bytes > available) break;
      end += character.length;
    }
    compact[field] = value.slice(0, end);
    break;
  }

  const payload = JSON.stringify(compact);
  if (Buffer.byteLength(payload) > contextGuard) {
    throw Error('The conversation context is too large. Shorten the message or project brief.');
  }
  return payload;
}
