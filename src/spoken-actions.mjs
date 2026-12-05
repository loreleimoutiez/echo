const fold = text => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const commands = new Set(`
  identity profile vision persona-import persona-activate persona-export voice-id
  memory memory-mode remember personal accept edit forget references references-used
  lorebooks lorebook-import lorebook-activate lorebook-export lorebook-edit
  lorebook-remove lore-entry-edit lore-entry-remove theme discord volume
  display-system display-quotas display-shortcuts display-playback display-status
  codex-chime voice-playback welcome-voice welcome-generate voice quota system
  clear morning-recap last-recap history attach attach-pages documents document-pages
  forget-document detach-file copy summary
`.trim().split(/\s+/));

const toggles = {
  'system summary': 'display-system', 'resume systeme': 'display-system',
  'usage quotas': 'display-quotas', 'les quotas': 'display-quotas',
  'keyboard shortcuts': 'display-shortcuts', 'les raccourcis clavier': 'display-shortcuts',
  'playback controls': 'display-playback', 'les controles audio': 'display-playback',
  'idle status': 'display-status', 'le statut pret': 'display-status',
  'codex chime': 'codex-chime', 'le son codex': 'codex-chime',
  'startup greeting': 'welcome-voice', "le message d'accueil": 'welcome-voice',
};

const destructive = new Set(['forget', 'forget-document', 'lorebook-remove', 'lore-entry-remove']);

export function createSpokenActions({ run, workspace }) {
  let pending;
  return {
    cancel() { pending = undefined; },
    async handle(text, signal) {
      const phrase = text.trim().replace(/^echo[, :]+/i, '').trim();
      const key = fold(phrase).replace(/[.!?]+$/, '').trim();
      if (pending) {
        const action = pending;
        if (/^(?:confirm|confirme|oui|yes)$/.test(key)) {
          pending = undefined;
          signal.throwIfAborted();
          return action.run();
        }
        if (/^(?:cancel|annule|non|no)$/.test(key)) {
          pending = undefined;
          return 'Cancelled.';
        }
        return action.prompt;
      }
      const confirm = (prompt, run) => {
        pending = { prompt: prompt + ' Say confirm or cancel.', run };
        return pending.prompt;
      };
      if (/^(?:voice help|aide vocale|que puis.je commander a la voix)$/.test(key)) {
        return 'Ask where you are, list or open tabs, or say Codex status. '
          + 'For settings, say set volume to 150 percent, change theme to Graphite, '
          + 'or run followed by an Echo command, such as run memory or run lorebooks.';
      }
      const result = await workspace(phrase, key, signal, confirm);
      if (result !== undefined) return result;
      let name, value;
      const volume = /^(?:(?:set|change) (?:the )?volume (?:to )?|(?:mets?|regle) (?:le )?volume (?:a )?)(\d{1,3})(?:\s*%| percent| pour cent)?$/.exec(key);
      const theme = /^(?:change (?:the )?theme to|set theme to|mets? le theme|choisis le theme)\s+(.+)$/.exec(key);
      const direct = /^(?:run|execute|lance la commande|commande)\s+\/?([a-z-]+)(?:\s+([\s\S]+))?$/i.exec(phrase);
      const toggle = /^(show|hide|enable|disable|affiche|masque|active|desactive) (.+)$/.exec(key);
      if (toggle && Object.hasOwn(toggles, toggle[2])) {
        name = toggles[toggle[2]];
        value = /^(show|enable|affiche|active)$/.test(toggle[1]) ? 'on' : 'off';
      } else if (volume) [name, value] = ['volume', volume[1]];
      else if (theme) [name, value] = ['theme', theme[1].replace(/\s+/g, '-')];
      else if (direct && commands.has(direct[1].toLowerCase())) [name, value] = [direct[1].toLowerCase(), direct[2] ?? ''];
      else if (/^(?:read|show|lis|liste)(?: me|.moi)? (?:my |mes |les )?(?:memories|souvenirs)$/.test(key)) name = 'memory';
      else if (/^(?:system status|etat du systeme|infos systeme)$/.test(key)) name = 'system';
      else if (/^(?:usage quotas|quotas restants|remaining quotas)$/.test(key)) name = 'quota';
      if (!name) return;
      signal.throwIfAborted();
      if (destructive.has(name) && value) return confirm(`Run ${name} on ${value}?`, () => run(name, value));
      return run(name, value ?? '');
    },
  };
}
