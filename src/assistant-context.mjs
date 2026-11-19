import { activeCards, relevantMemories } from './context.mjs';

export const defaultPersona = 'Be a warm, candid, curious companion and a pragmatic work partner. Follow my topic and tone, whether we are chatting about everyday life, hobbies, ideas, feelings, humor, or work. Let casual conversation unfold naturally. When we work together, help me think through tradeoffs and challenge assumptions when it helps.';

function localClock() {
  const now = new Date();
  const format = new Intl.DateTimeFormat('en-GB', {
    dateStyle: 'full', timeStyle: 'long', hourCycle: 'h23',
  });
  return { iso: now.toISOString(), timeZone: format.resolvedOptions().timeZone, local: format.format(now) };
}

export function contextFor(store, session, message, capture, { handoff = false } = {}) {
  const history = store.getMessages(session.id).filter(row => row.status === 'completed').slice(-14);
  const query = handoff ? [message, ...history.filter(row => row.role === 'user').map(row => row.text)].join('\n') : message;
  return {
    ...(handoff ? { mode: 'handoff' } : { clock: localClock() }),
    persona: (store.get('workspacePersona') || defaultPersona).slice(0, 4000),
    userProfile: store.get('workspaceProfile').slice(0, 4000),
    project: session.cwd,
    productBrief: (store.card(`vision-${session.id}`)?.text || '').slice(0, 8000),
    summary: session.summary.slice(0, 3000),
    memories: relevantMemories(store.memories(session.cwd), query, 16)
      .map(({ id, scope, text }) => ({ ...(id ? { id } : {}), scope, text: text.slice(0, 800).toWellFormed() })),
    references: activeCards(store.cards(session.cwd).filter(card => card.id !== `vision-${session.id}`), query)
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
