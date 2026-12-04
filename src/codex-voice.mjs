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

// Match Codex's interactive controls, not questions written in an ordinary reply.
export function codexNeedsInput(screen) {
  const lines = screen.trimEnd().split('\n').map(line => line.trim());
  const footer = lines.slice(-6).join(' ');
  if (/^(?:›|❯)(?:\s|$)/m.test(lines.slice(-4).join('\n'))
      && /(?:context left|for shortcuts)/i.test(footer)) return;

  const screenText = lines.join(' ');
  const approval = /Would you like to (?:run the following command|make the following edits|grant these permissions|send input to (?:the existing )?terminal)\b/i.test(screenText);
  const options = lines.some(line => /^(?:[›❯]\s*)?\d+[.)]\s+(?:Yes|Allow|Approve|No|Deny|Reject)\b/i.test(line));
  const confirm = /(?:enter|return|↵)\s+to\s+(?:confirm|submit|select)|(?:esc|escape)\s+to\s+(?:cancel|deny)/i.test(footer);
  const approvalChoice = /yes, (?:just this once|grant these permissions|and (?:allow|don.t ask again))/i.test(screenText);
  const questionnaire = /\bto (?:submit(?: all| answer)?|navigate fields)\b/i.test(footer)
    && /\b(?:to navigate fields|change field|add details in notes|none of the above|answer required fields)\b/i.test(screenText);
  // The approval title can disappear above the captured screen for long requests.
  // Codex's paired choices and confirmation footer still identify the prompt.
  const menu = lines.slice(-10);
  const pairedChoices = menu.some(line => /^(?:[›❯]\s*)?\d+[.)]\s+yes, proceed\s*\(y\)/i.test(line))
    && menu.some(line => /^(?:[›❯]\s*)?\d+[.)]\s+no, and tell codex what to do differently\s*\(esc\)/i.test(line));
  const approvalFooter = /press enter to confirm or esc to cancel/i.test(footer);
  if ((pairedChoices && approvalFooter) || (confirm && (options || approvalChoice) && (approval || approvalChoice))) {
    return 'approval';
  }
  if (questionnaire) return 'question';
}

function readCodexReply(file, completedOnly) {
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
    let position = offset + Buffer.byteLength(buffer.subarray(0, bytes));
    for (const line of lines.reverse()) {
      position -= Buffer.byteLength(line) + 1;
      try {
        const { type, payload, timestamp } = JSON.parse(line);
        if (type === 'event_msg' && ['task_complete', 'turn_complete'].includes(payload?.type)
          && typeof payload.last_agent_message === 'string' && payload.last_agent_message.trim()) {
          return completedOnly ? { key: payload.turn_id || position, timestamp } : payload.last_agent_message;
        }
        if (!completedOnly && type === 'response_item' && payload?.role === 'assistant' && payload.phase === 'final_answer') {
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

export function lastCodexReply(file) {
  return readCodexReply(file, false);
}

export function lastCodexCompletion(file) {
  return readCodexReply(file, true);
}

export function createCodexVoice({ cwd, tabs, favorites, open, send, read, summarize, attention, focus, readPrompt }) {
  let preferred;
  let pending;

  function namedTab(sessions, key) {
    const words = ` ${key.replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
    const matches = sessions.filter(tab => {
      const name = normalize(tab.name).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
      return name && name !== 'codex' && words.includes(` ${name} `);
    });
    return matches.length === 1 ? matches[0] : undefined;
  }

  function target(key = '') {
    const sessions = tabs();
    const unread = sessions.filter(tab => tab.unread);
    return namedTab(sessions, key) || sessions.find(tab => tab.id === preferred) || sessions.find(tab => tab.active)
      || (unread.length === 1 ? unread[0] : undefined)
      || (sessions.length === 1 ? sessions[0] : undefined);
  }

  async function handle(voiceText, signal) {
    const text = voiceText.trim();
    const key = normalize(text).replace(/^echo[, :]+/, '').replace(/[.!?]+$/g, '').trim();
    const french = /\b(?:ouvre|lance|demande|dicte|envoie|lis|resume.moi|fais.moi|annule|confirme|oui|non|corrige|qui|quel|quelle|quelles|quels|attend|attendent|besoin|est-ce|donne|dis)\b/.test(key);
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

    const waitingIntent = /(?:qui a besoin de moi|(?:session|onglet|codex|qui|which|tab|anyone).*(?:attend|attent|besoin|autorisation|waiting|needs? (?:me|input|approval)|requires? (?:input|approval)))/.test(key);
    const promptIntent = /^(?:lis(?:.moi)?|read(?: me)?)\b.*(?:demande|question|autorisation|approval|prompt)/.test(key);
    const focusIntent = /^(?:ouvre|affiche|va sur|switch to|focus|show me)\b/.test(key);
    const waiting = (waitingIntent || promptIntent || focusIntent) ? attention?.() ?? [] : [];
    const named = namedTab(waiting, key);
    if (waitingIntent || promptIntent || (focusIntent && named)) {
      if (!waiting.length) return local('Aucune session Codex ne demande ton attention.', 'No Codex session is waiting for you.');
      const tab = named ?? (waiting.length === 1 ? waiting[0] : undefined);
      if ((promptIntent || focusIntent) && tab) {
        signal.throwIfAborted();
        if (focusIntent) {
          focus?.(tab);
          preferred = tab.id;
          return local(`Onglet ${tab.name} ouvert.`, `Switched to ${tab.name}.`);
        }
        return readPrompt?.(tab) || local('La demande a disparu.', 'That prompt has closed.');
      }
      return waiting.map(item => item.kind === 'approval'
        ? local(`${item.name} attend une autorisation.`, `${item.name} needs approval.`)
        : local(`${item.name} attend une réponse.`, `${item.name} is waiting for an answer.`)).join(' ');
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
    if (summary || /^(?:lis(?:.moi)?|read(?: me)?)\b.*(?:derniere reponse|latest reply|last (?:reply|response))/.test(key)) {
      const tab = target(key);
      if (!tab) return noTarget();
      const reply = read(tab);
      if (!reply) return local('Je ne trouve pas encore de réponse finale dans cet onglet Codex.',
        'That Codex tab has no saved final reply yet.');
      return summary ? summarize(reply, text, signal) : reply;
    }
  }

  return { handle, cancel() { pending = undefined; } };
}
