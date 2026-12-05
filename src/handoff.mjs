import { spawn } from 'node:child_process';
import { mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { tmuxArgument, tmuxDirectory } from './workspace-controls.mjs';
import { readBoundedUtf8 } from './imports.mjs';

const briefLimit = 16_000;

function validateBrief(text) {
  if (typeof text !== 'string' || !text.isWellFormed() || !text.trim()
    || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(text)
    || Buffer.byteLength(text) > briefLimit) {
    throw Error(`The Codex brief must be nonempty UTF-8 text of at most ${briefLimit} bytes without terminal control characters.`);
  }
  return text;
}

function directory(cwd, value) {
  const resolved = realpathSync(path.resolve(cwd, value === '~' ? homedir()
    : value.startsWith('~/') ? path.join(homedir(), value.slice(2)) : value));
  if (!statSync(resolved).isDirectory()) throw Error('Choose a project directory.');
  return resolved;
}

async function editBrief(text, input, signal) {
  const temp = mkdtempSync(path.join(tmpdir(), 'echo-handoff-'));
  try {
    const file = path.join(temp, 'brief.md');
    writeFileSync(file, text, { mode: 0o600 });
    const raw = process.stdin.isRaw;
    if (!input.closed) input.pause();
    try {
      if (raw) process.stdin.setRawMode(false);
      const editor = process.env.VISUAL || process.env.EDITOR || 'vi';
      await new Promise((resolve, reject) => {
        const child = spawn(editor, [file], { stdio: 'inherit', signal });
        let failure;
        child.once('error', error => { failure = error; });
        child.once('close', code => {
          if (failure) reject(failure);
          else if (code !== 0) reject(Error('The editor did not finish successfully.'));
          else resolve();
        });
      });
    } finally {
      if (!input.closed) {
        if (raw) process.stdin.setRawMode(true);
        input.resume();
      }
    }
    return validateBrief(readBoundedUtf8(file, briefLimit, { ignoreBOM: true }));
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export const handoffHelp = `/handoff [focus]       Draft a Codex brief and show its preview
/handoff-preview       Show the draft and target directory
/handoff-edit          Edit the multiline draft and show the result
/handoff-target <path> Change the target project directory
/handoff-send          Open native Codex with the draft
/handoff-cancel        Discard the draft`;

export function handoffCommands({ cwd, draft, print, previewText, input, tmux, findCodex, signal, conversationGeneration }) {
  let pending;
  function preview() {
    print(`Codex target: ${JSON.stringify(pending.target)}`);
    print('--- Codex brief ---');
    previewText(pending.text);
    print('--- End of brief ---');
  }

  const command = async (name, value) => {
    if (name !== 'handoff' && !['handoff-preview', 'handoff-edit', 'handoff-target',
      'handoff-send', 'handoff-cancel'].includes(name)) return false;
    if (value && name !== 'handoff' && name !== 'handoff-target') throw Error(`Usage: /${name}`);
    if (name === 'handoff') {
      const target = pending?.target ?? directory(cwd, cwd);
      const generation = conversationGeneration?.();
      const text = validateBrief(await draft(value));
      if (generation !== conversationGeneration?.()) throw Error('Echo conversations were reset.');
      pending = { text, target };
      preview();
      return true;
    }
    if (!pending) throw Error('Create a Codex brief with /handoff first.');
    switch (name) {
      case 'handoff-preview':
        preview();
        break;
      case 'handoff-edit': {
        const generation = conversationGeneration?.();
        const text = await editBrief(pending.text, input, signal);
        if (generation !== conversationGeneration?.()) throw Error('Echo conversations were reset.');
        pending.text = text;
        preview();
        break;
      }
      case 'handoff-target':
        if (!value) throw Error('Usage: /handoff-target <path>');
        pending.target = directory(cwd, value);
        preview();
        break;
      case 'handoff-send': {
        const target = directory(cwd, pending.target);
        if (target !== pending.target) throw Error('The target moved. Choose it again with /handoff-target.');
        const executable = findCodex();
        tmux(['new-window', '-a', '-t', 'echo:{end}', '-c', tmuxDirectory(target),
          '-n', 'Codex', 'env', '-u', 'ECHO_CHAT_API_KEY', tmuxArgument(executable), '--', tmuxArgument(pending.text)]);
        pending = undefined;
        print('Brief sent to Codex.');
        break;
      }
      case 'handoff-cancel':
        pending = undefined;
        print('Codex brief discarded.');
        break;
    }
    return true;
  };
  command.discard = () => { pending = undefined; };
  return command;
}
