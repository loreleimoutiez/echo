import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import path from 'node:path';

const normalize = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

export function codexComposerReady(screen, cursorRow) {
  const prompt = screen.split('\n')[cursorRow];
  if (!/^(?:\s|\x1b\[[\d;]*m)*›/.test(prompt ?? '')) return false;
  const content = prompt.slice(prompt.indexOf('›') + 1).trim();
  if (!content.replace(/\x1b\[[\d;]*m/g, '').trim()) return true;
  const prefix = /^(?:\x1b\[[\d;]*m|\s)*/.exec(content)[0];
  let dim = false;
  for (const match of prefix.matchAll(/\x1b\[([\d;]*)m/g)) {
    const codes = match[1].split(';').map(Number);
    for (let i = 0; i < codes.length; i++) {
      const code = codes[i];
      if (code === 0 || code === 22) dim = false;
      else if (code === 2) dim = true;
      else if ([38, 48, 58].includes(code)) i += codes[i + 1] === 2 ? 4 : codes[i + 1] === 5 ? 2 : 0;
    }
  }
  return dim;
}

export function lastCodexReply(file) {
  if (!file) return;
  let descriptor;
  try {
    descriptor = openSync(file, 'r');
    const { size } = fstatSync(descriptor);
    const offset = Math.max(0, size - 512 * 1024);
    const buffer = Buffer.alloc(size - offset);
    const bytes = readSync(descriptor, buffer, 0, buffer.length, offset);
    const lines = buffer.subarray(0, bytes).toString('utf8').split('\n');
    if (offset) lines.shift();
    for (const line of lines.reverse()) {
      try {
        const { type, payload } = JSON.parse(line);
        if (type === 'event_msg' && ['task_complete', 'turn_complete'].includes(payload?.type)
          && typeof payload.last_agent_message === 'string' && payload.last_agent_message.trim()) {
          return payload.last_agent_message;
        }
        if (type === 'response_item' && payload?.role === 'assistant' && payload.phase === 'final_answer') {
          const reply = payload.content?.map(part => part.text || '').join('\n');
          if (reply?.trim()) return reply;
        }
      } catch { /* The writer may be appending the last line. */ }
    }
  } catch {
    // A thread can exist before Codex has saved a response on disk.
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

export function createCodexVoice({ cwd, tabs, favorites, open, send, read, summarize }) {
  let preferred;
  let pending;

  function target() {
    const sessions = tabs();
    return sessions.find(tab => tab.id === preferred) || sessions.find(tab => tab.active)
      || (sessions.length === 1 ? sessions[0] : undefined);
  }

  async function handle(voiceText, signal) {
    const text = voiceText.trim();
    const key = normalize(text).replace(/[.!?]+$/g, '').trim();
    const french = /\b(?:ouvre|lance|demande|dicte|envoie|lis|resume.moi|fais.moi|annule|confirme|oui|non|corrige)\b/.test(key);
    const local = (fr, en) => french ? fr : en;
    const noTarget = () => local(
      'Il me faut un onglet Codex précis. Sélectionne-le, ou ouvre Codex dans un dossier favori.',
      'Choose a Codex tab first, or open Codex in a favorite folder.',
    );
    if (pending) {
      const fr = pending.french;
      const response = (a, b) => fr ? a : b;
      if (/^(?:oui|confirme|envoie|vas.y|yes|confirm|send it|go ahead)$/.test(key)) {
        const { tab, message } = pending;
        pending = undefined;
        const current = tabs().find(item => item.id === tab.id && item.pane === tab.pane);
        if (!current) return response('Cet onglet Codex est fermé.', 'That Codex tab has closed.');
        signal.throwIfAborted();
        const sent = send(current, message);
        return sent ? response(`Message envoyé à ${current.name}.`, `Message sent to ${current.name}.`)
          : response('Je ne peux pas vérifier que le champ Codex est vide. Vérifie-le avant de dicter à nouveau.',
            'I could not verify that the Codex composer is empty. Check it before dictating again.');
      }
      if (/^(?:non|annule|cancel|no|stop)$/.test(key)) {
        pending = undefined;
        return response('Envoi annulé.', 'Sending cancelled.');
      }
      const correction = /^(?:corrige(?: le message)?(?: en)?|remplace par|change(?: it)? to|correct to)\s*[:«,]?\s+(.+)$/i.exec(text);
      if (correction) pending.message = correction[1];
      return response(
        `Pour ${pending.tab.name} dans ${pending.tab.directory}. Message : ${pending.message}. Dis « confirme », « corrige » ou « annule ».`,
        `To ${pending.tab.name} in ${pending.tab.directory}. Message: ${pending.message}. Say confirm, correct, or cancel.`,
      );
    }

    if (/^(?:ouvre|lance|open|start)\s+(?:un\s+)?codex\b/.test(key)) {
      const folder = key.match(/\b(?:dans|in|at)\s+(?:(?:le|mon|the|my)\s+)?(?:(?:projet|dossier|project|folder)\s+)?(.+)$/)?.[1];
      const label = folder && folder.replace(/^(?:le|mon|the|my)\s+/, '').replace(/^["'«]\s*|\s*["'»]$/g, '');
      const choices = [...new Set([cwd, ...favorites()])].filter(item =>
        !label ? item === cwd : normalize(path.basename(item)) === label || normalize(item) === label);
      if (choices.length !== 1) {
        return local('Je ne trouve pas un dossier unique. Donne le nom d’un dossier favori.',
          'I could not match one folder. Say the name of a saved favorite folder.');
      }
      signal.throwIfAborted();
      preferred = open(choices[0]);
      return local(`Codex ouvert dans ${choices[0]}.`, `Codex opened in ${choices[0]}.`);
    }

    const dictate = /^(?:demande(?:\s+a\s+codex|[- ]lui)|dis\s+a\s+codex|dicte\s+a\s+codex|ask\s+(?:codex|it)|tell\s+codex)\s*[:«,]?\s+/.exec(normalize(text));
    if (dictate) {
      const tab = target();
      if (!tab) return noTarget();
      const message = text.slice(dictate[0].length).trim();
      if (!message) return;
      pending = { tab, message, french };
      return local(`Pour ${tab.name} dans ${tab.directory}. Message : ${message}. Dis « confirme », « corrige » ou « annule ».`,
        `To ${tab.name} in ${tab.directory}. Message: ${message}. Say confirm, correct, or cancel.`);
    }

    const summary = /^(?:resume.moi|fais.moi un resume|summari[sz]e|give me a summary)\b.*(?:codex|ou on en est|where we are)/.test(key);
    if (summary || /^(?:lis(?:.moi)?|read(?: me)?)\b.*(?:derniere reponse|latest reply|last (?:reply|response)).*codex/.test(key)) {
      const tab = target();
      if (!tab) return noTarget();
      const reply = read(tab);
      if (!reply) return local('Je ne trouve pas encore de réponse finale dans cet onglet Codex.',
        'That Codex tab has no saved final reply yet.');
      return summary ? summarize(reply, text, signal) : reply;
    }
  }

  return { handle, cancel() { pending = undefined; } };
}
