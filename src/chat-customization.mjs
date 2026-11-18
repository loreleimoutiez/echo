import { defaultPersona } from './assistant-context.mjs';
import { readPersona, personaText, readLorebook, voiceId } from './imports.mjs';

export const customizationHelp = `/persona-import <file>  Preview a Markdown or JSON personality
/persona-activate       Activate the previewed personality
/voice-id [id]          View or set the saved ElevenLabs voice ID
/lorebook-import <file> Preview a JSON lorebook
/lorebook-activate     Activate the previewed lorebook
/lorebooks             List available lorebooks and their entries
/lorebook-edit <id> <personal|project> <title>
/lorebook-remove <id>
/lore-entry-edit <id> <entry JSON>
/lore-entry-remove <id>
/references-used       Show references sent in the last successful turn`;

function describeEntry({ title, keywords, text }) {
  return `${title} [${keywords.length ? keywords : 'always'}]\n${text}`;
}

export function customizationCommands(store, cwd, sessionId, print) {
  let personaPreview;
  let bookPreview;

  function activatePersona({ name = '', instructions, voiceId: voice }) {
    store.transaction(() => {
      store.set('workspacePersona', instructions);
      store.set('workspacePersonaName', name);
      if (voice !== undefined) store.set('voiceId', voice);
    });
  }

  return function command(name, value) {
    switch (name) {
      case 'identity': {
        if (value) {
          activatePersona({ instructions: personaText(value) });
          personaPreview = undefined;
        }
        const profile = store.get('workspacePersonaName');
        print([profile && `Echo · Active profile: ${profile}`, store.get('workspacePersona') || defaultPersona]
          .filter(Boolean).join('\n\n'));
        break;
      }
      case 'persona-import':
        personaPreview = undefined;
        personaPreview = readPersona(cwd, value);
        print([
          personaPreview.name ? `Personality preview · ${personaPreview.name}` : 'Personality preview',
          personaPreview.instructions,
          personaPreview.voiceId && `Saved voice on activation: ${personaPreview.voiceId}`,
          'Run /persona-activate to apply.',
        ].filter(Boolean).join('\n\n'));
        break;
      case 'persona-activate':
        if (value || personaPreview === undefined) throw Error('Preview a personality with /persona-import, then run /persona-activate.');
        activatePersona(personaPreview);
        personaPreview = undefined;
        print('Personality activated.');
        break;
      case 'voice-id':
        if (value) store.set('voiceId', voiceId(value));
        print(`Saved voice ID: ${store.get('voiceId')}`);
        if (process.env.ELEVENLABS_VOICE_ID) print(`Environment voice ID in use: ${process.env.ELEVENLABS_VOICE_ID}`);
        break;
      case 'lorebook-import':
        bookPreview = undefined;
        bookPreview = readLorebook(cwd, value);
        print(`Lorebook preview · ${bookPreview.title} (${bookPreview.scope})\n\n${bookPreview.entries.map(describeEntry).join('\n\n')}\n\nRun /lorebook-activate to apply.`);
        break;
      case 'lorebook-activate': {
        if (value || !bookPreview) throw Error('Preview a lorebook with /lorebook-import, then run /lorebook-activate.');
        const id = store.activateLorebook(bookPreview, cwd);
        bookPreview = undefined;
        print(`Lorebook activated · ${id}`);
        break;
      }
      case 'lorebooks': {
        const books = store.lorebooks(cwd);
        if (!books.length) print('No lorebooks in this project.');
        for (const book of books) {
          print(`${book.id} · ${book.title} (${book.cwd ? 'project' : 'personal'})`);
          for (const entry of store.loreEntries(book.id)) print(`  ${entry.id} · ${describeEntry(entry)}`);
        }
        break;
      }
      case 'lorebook-edit': {
        const [, id, scope, title] = value.match(/^(\S+)\s+(\S+)\s+(.+)$/) || [];
        if (!title) throw Error('Usage: /lorebook-edit <id> <personal|project> <title>');
        store.editLorebook(id, cwd, { title, scope });
        print('Lorebook updated.');
        break;
      }
      case 'lorebook-remove':
        store.removeLorebook(value, cwd);
        print('Lorebook removed.');
        break;
      case 'lore-entry-edit': {
        const [, id, json] = value.match(/^(\S+)\s+(.+)$/) || [];
        if (!json) throw Error('Usage: /lore-entry-edit <id> <entry JSON>');
        if (Buffer.byteLength(json) > 32_000) throw Error('Entry JSON may contain up to 32,000 bytes.');
        store.changeLoreEntry(id, cwd, JSON.parse(json));
        print('Lorebook entry updated.');
        break;
      }
      case 'lore-entry-remove':
        store.changeLoreEntry(value, cwd);
        print('Lorebook entry removed.');
        break;
      case 'references-used': {
        const saved = store.get(`lastReferences:${sessionId}`);
        if (!saved) print('No successful AWF turn recorded for this chat.');
        else {
          const references = JSON.parse(saved);
          if (!references.length) print('The last successful AWF turn included no references.');
          for (const { id, title, text } of references) print(`${title}${id ? ` · ${id}` : ''}\n${text}`);
        }
        break;
      }
      default: return false;
    }
    return true;
  };
}
