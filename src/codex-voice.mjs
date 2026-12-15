import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { tmuxArgument } from './workspace-controls.mjs';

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

export function codexActivity(screen, cursorRow, inMode = false) {
  const attention = codexNeedsInput(screen);
  if (attention) return attention;
  if (inMode) return 'unavailable';
  const lines = screen.replace(/\x1b\[[\d;]*m/g, '').trimEnd().split('\n');
  // Codex can append background-terminal hints or wrap the working line in a narrow pane.
  const footer = lines.slice(-12);
  const working = /^\s*(?:[•◦·⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]\s*)?.*\(\s*(?:\d+[hms]\s*)+[•·]\s*esc(?:ape)?\s+to\s+interrupt\s*\)?(?:\s*[·•]|\s*$)/i;
  if (footer.some((line, index) => working.test(line)
    || (!line.trimEnd().endsWith(')') && working.test(line + ' ' + (footer[index + 1] ?? '').trim())))) return 'working';
  if (!Number.isInteger(cursorRow)) return 'unavailable';
  if (codexComposerReady(screen, cursorRow)) return 'ready';
  return /^\s*›/.test(lines[cursorRow] ?? '') ? 'draft' : 'unavailable';
}

export function readCodexActivity(tmux, pane) {
  try {
    const screen = tmux(['capture-pane', '-p', '-e', '-t', pane]);
    const cursor = tmux(['display-message', '-p', '-t', pane, '#{pane_in_mode} #{cursor_y}']).trim();
    const row = /^0 (\d+)$/.exec(cursor)?.[1];
    return codexActivity(screen, row === undefined ? undefined : Number(row), row === undefined);
  } catch {
    return 'unavailable';
  }
}

export function sendToCodex(tmux, pane, message) {
  if (!/^%\d+$/.test(pane) || readCodexActivity(tmux, pane) !== 'ready') return false;
  const buffer = 'echo-msg-' + randomBytes(8).toString('hex');
  tmux(['set-buffer', '-b', buffer, '--', tmuxArgument(message.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')),
    ';', 'paste-buffer', '-p', '-d', '-b', buffer, '-t', pane, ';', 'send-keys', '-t', pane, 'Enter']);
  return true;
}

export function readCodexApproval(tmux, pane) {
  const screen = tmux(['capture-pane', '-p', '-t', pane]).trimEnd();
  const lines = screen.split('\n');
  const heading = lines.findLastIndex(line => /Would you like to(?: run the following command| make the following edits)/i.test(line));
  // Only expose the one-time menu when both explicit shortcut labels are visible.
  if (heading < 0 || codexNeedsInput(screen) !== 'approval') return;
  const text = lines.slice(heading).map(line => line.trimEnd()).join('\n').trim();
  if (text.length > 1800 || !/^\s*(?:[›❯]\s*)?1[.)]\s+yes, proceed\s*\(y\)\s*$/im.test(text)
    || !/^\s*(?:[›❯]\s*)?\d+[.)]\s+no, and tell codex what to do differently\s*\(esc\)\s*$/im.test(text)
    || !/press enter to confirm or esc to cancel/i.test(lines.slice(-6).join(' '))) return;
  const mode = tmux(['display-message', '-p', '-t', pane, '#{pane_in_mode}']).trim();
  if (mode !== '0') return;
  return text;
}

const approvalHeading = /(?:Would you like to (?:run the following command|make the following edits|grant these permissions|send input to (?:(?:the existing )?terminal))|Do you want to approve network access to|Allow the .+? MCP server to run tool|Codex cannot display this form from)/i;
const planHeading = /\bImplement this plan\?/i;
const numberedQuestion = /(?:^|\s)Question\s+\d+\s*\/\s*\d+\b/i;
const menuSubmit = /(?:\b(?:enter|return)\b|↵)(?:\s*\([^)]*\))?\s+to\s+(?:submit|confirm|select)\b/i;

export function readCodexPrompt(tmux, pane) {
  const screen = tmux(['capture-pane', '-p', '-J', '-t', pane, '-S', '-24']);
  const kind = codexNeedsInput(screen);
  if (!kind) return;
  const lines = screen.trimEnd().split('\n');
  const heading = lines.findLastIndex(line =>
    kind === 'approval' ? approvalHeading.test(line) : numberedQuestion.test(line) || planHeading.test(line));
  const screenPrompt = lines.slice(heading >= 0 ? heading : -12).join('\n').trim();
  const promptLimit = 12_000;
  const result = { kind, text: screenPrompt.slice(0, promptLimit).toWellFormed() };
  const footer = lines.slice(-6).join(' ');
  // Only submit single menus whose selection and Enter behavior are visible.
  if (heading < 0 || screenPrompt.length > promptLimit
      || !menuSubmit.test(footer)
      || /submit all|navigate fields|add details/i.test(footer)) return result;
  const options = lines.slice(heading + 1).flatMap(line => {
    const option = /^\s*([›❯])?\s*(\d{1,2})[.)]\s+(.+?)\s*$/.exec(line);
    return option ? [{ number: Number(option[2]), label: option[3], selected: Boolean(option[1]) }] : [];
  });
  const selected = options.findIndex(option => option.selected);
  if (options.length >= 2 && options.length <= 9 && selected >= 0
      && options.filter(option => option.selected).length === 1
      && options.every((option, index) => option.number >= 1 && option.number <= 9 && (!index || option.number > options[index - 1].number))) {
    const mode = tmux(['display-message', '-p', '-t', pane, '#{pane_in_mode}']).trim();
    if (mode === '0') result.options = options;
  }
  return result;
}

export const codexActivityLabel = {
  ready: 'ready', working: 'still working', approval: 'waiting for approval',
  question: 'waiting for an answer', draft: 'holding a draft',
  unavailable: 'not ready or unavailable',
};

// Match Codex's interactive controls, not questions written in an ordinary reply.
export function codexNeedsInput(screen) {
  const lines = screen.trimEnd().split('\n').map(line => line.trim());
  const footer = lines.slice(-6).join(' ');
  if (/^(?:›|❯)(?:\s|$)/m.test(lines.slice(-4).join('\n'))
      && /(?:context left|for shortcuts)/i.test(footer)) return;

  const screenText = lines.join(' ');
  const approval = approvalHeading.test(screenText);
  const options = lines.some(line => /^(?:[›❯]\s*)?\d+[.)]\s+(?:Yes|Allow|Approve|No|Deny|Reject|Accept|Decline)\b/i.test(line));
  const confirm = menuSubmit.test(footer) || /(?:esc|escape)\s+to\s+(?:cancel|deny)/i.test(footer);
  const approvalChoice = /yes, (?:just this once|grant these permissions|and (?:allow|don.t ask again))/i.test(screenText);
  const questionnaire = /\bto (?:submit(?: all| answer)?|navigate (?:fields|questions)|choose an answer)\b/i.test(footer)
    && (numberedQuestion.test(screenText)
      || /\b(?:to navigate fields|change field|add details in notes|none of the above|answer required fields)\b/i.test(screenText));
  // The approval title can disappear above the captured screen for long requests.
  // Codex's paired choices and confirmation footer still identify the prompt.
  const menu = lines.slice(-10);
  const pairedChoices = menu.some(line => /^(?:[›❯]\s*)?\d+[.)]\s+yes, proceed\s*\(y\)/i.test(line))
    && menu.some(line => /^(?:[›❯]\s*)?\d+[.)]\s+no, and tell codex what to do differently\s*\(esc\)/i.test(line));
  const approvalFooter = /press enter to confirm or esc to cancel/i.test(footer);
  if ((pairedChoices && approvalFooter) || (confirm && (options || approvalChoice) && (approval || approvalChoice))) {
    return 'approval';
  }
  if (questionnaire || (planHeading.test(screenText) && options && confirm)) return 'question';
}

function readCodexReply(file, completedOnly) {
  if (!file) return;
  let descriptor;
  try {
    descriptor = openSync(file, 'r');
    const { size } = fstatSync(descriptor);
    const offset = Math.max(0, size - 4 * 1024 * 1024);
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
        if (!completedOnly && type === 'event_msg' && payload?.type === 'agent_message'
          && payload.phase === 'final_answer' && typeof payload.message === 'string' && payload.message.trim()) {
          return payload.message;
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

export function createCodexVoice({ cwd, tabs, favorites, open, send, read, summarize, attention, focus, readPrompt, activity }) {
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
    const french = /\b(?:ouvre|lance|demande|dicte|envoie|lis|resume.moi|fais.moi|annule|confirme|oui|non|corrige|qui|quel|quelle|quelles|quels|attend|attendent|besoin|est-ce|donne|dis|etat|travaille|travaillent)\b/.test(key);
    const local = (fr, en) => french ? fr : en;
    const noTarget = () => local(
      'Il me faut un onglet Codex précis. Sélectionne-le, ou ouvre Codex dans un dossier favori.',
      'Choose a Codex tab first, or open Codex in a favorite folder.',
    );
    if (/^(?:codex status|status of codex|which .*working|etat (?:de |des sessions )?codex|quelles? .*travaille(?:nt)?|qui travaille)\b/.test(key)) {
      const sessions = tabs();
      if (!sessions.length) return local('Aucune session Codex ouverte.', 'No Codex sessions are open.');
      return sessions.map(tab => {
        const state = activity?.(tab) ?? 'unavailable';
        const labels = { ready: 'disponible', working: 'en cours', approval: 'en attente d’une autorisation',
          question: 'en attente d’une réponse', draft: 'avec un brouillon', unavailable: 'indisponible' };
        return `${tab.name} : ${local(labels[state], codexActivityLabel[state])}.`;
      }).join(' ');
    }
    if (pending) {
      const fr = pending.french;
      const response = (a, b) => fr ? a : b;
      if (/^(?:oui|confirme|envoie|vas.y|yes|confirm|send it|go ahead)$/.test(key)) {
        const { tab, message } = pending;
        pending = undefined;
        const current = tabs().find(item => item.id === tab.id && item.pane === tab.pane);
        if (!current) return response('Cet onglet Codex est fermé.', 'That Codex tab has closed.');
        signal.throwIfAborted();
        const state = activity?.(current);
        if (state && state !== 'ready') {
          pending = { tab: current, message, french: fr };
          return response(`Je garde ton message pour ${current.name}. ${state === 'working' ? 'Codex travaille encore.' : 'Son champ de saisie est indisponible.'} Tu pourras confirmer à nouveau ou annuler.`,
            `I kept your message for ${current.name}. Codex is ${codexActivityLabel[state]}. Confirm again when ready, or cancel.`);
        }
        const sent = send(current, message);
        if (!sent) pending = { tab: current, message, french: fr };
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
      if (activity?.(tab) === 'working') {
        return local(`Codex travaille encore dans ${tab.name}, dossier ${tab.directory}. Je garde ton message : ${message}. Confirme quand Codex est disponible, ou annule.`,
          `Codex is still working in ${tab.name}, folder ${tab.directory}. I kept your message: ${message}. Confirm when Codex is ready, or cancel.`);
      }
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

  return { handle, get pending() { return Boolean(pending); }, cancel() { pending = undefined; } };
}
