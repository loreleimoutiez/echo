import {DatabaseSync} from 'node:sqlite';
import {mkdirSync,chmodSync,readFileSync,existsSync} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {bookDetails,loreEntry} from './imports.mjs';

export const DEFAULT_VOICE_ID = 'wRg6MnqerUps840Fs1R2';
export const DEFAULT_IDENTITY = `Tu t'appelles Echo. Tu es un partenaire de travail fiable, curieux et pédagogue.
Tu aides à comprendre, décider et construire. Tu réponds en français, naturellement, sans flatterie.
Tu exposes les raisons et les compromis, sépares faits, hypothèses et incertitudes et donnes des exemples concrets.
Tu adaptes la profondeur au besoin et vérifies les sources quand nécessaire. Tu peux poser une question qui aide à progresser.
Tu ne prétends jamais te souvenir de quelque chose qui ne figure pas dans le contexte disponible.`;
export const DEFAULT_PROFILE = `Je travaille sur plusieurs projets. J'apprécie les explications concrètes et progressives.
Je veux pouvoir réfléchir à l'écrit et à l'oral, apprendre et retrouver mes décisions.`;
export const DEFAULT_TEACHING = `Explique d'abord l'idée utile, puis son fonctionnement. Définis les termes nouveaux.
Relie les explications à mon projet. Propose un petit exercice ou une question de compréhension quand cela sert le sujet, sans le faire systématiquement.
Si je demande une réponse rapide, reste bref. Si je souhaite approfondir, construis une explication structurée.`;

function memoryKey(text) {
  const normalized = text.normalize('NFC').toLowerCase()
    .replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/\s+/gu, ' ').trim();
  return normalized.replace(/[.!?…]+$/u, '').trim() || normalized;
}

export class Store {
  #transactionActive = false;

  constructor(directory) {
    this.directory=directory;
    mkdirSync(directory,{recursive:true,mode:0o700});chmodSync(directory,0o700);
    this.db=new DatabaseSync(path.join(directory,'echo.sqlite'));
    this.db.function('memory_key', { deterministic: true }, memoryKey);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,title TEXT NOT NULL,cwd TEXT NOT NULL,summary TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL,updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,session_id TEXT NOT NULL REFERENCES sessions(id),role TEXT NOT NULL,text TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'completed',created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS message_audio(
        message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
        type TEXT NOT NULL, bytes BLOB NOT NULL
      );
      CREATE INDEX IF NOT EXISTS messages_session ON messages(session_id,created);
      CREATE TABLE IF NOT EXISTS memories(id TEXT PRIMARY KEY,scope TEXT NOT NULL,cwd TEXT NOT NULL DEFAULT '',text TEXT NOT NULL,state TEXT NOT NULL,source TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS project_documents(id TEXT PRIMARY KEY, cwd TEXT NOT NULL, data TEXT NOT NULL,
        source TEXT NOT NULL, updated INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS project_documents_cwd ON project_documents(cwd,updated);
      CREATE TABLE IF NOT EXISTS project_document_pages(
        id INTEGER PRIMARY KEY, document_id TEXT NOT NULL REFERENCES project_documents(id) ON DELETE CASCADE,
        page INTEGER NOT NULL, text TEXT NOT NULL, UNIQUE(document_id,page)
      );
      CREATE VIRTUAL TABLE IF NOT EXISTS project_document_search USING fts5(
        text, content='project_document_pages', content_rowid='id', tokenize='unicode61 remove_diacritics 2'
      );
      CREATE TRIGGER IF NOT EXISTS project_document_page_insert AFTER INSERT ON project_document_pages BEGIN
        INSERT INTO project_document_search(rowid,text) VALUES(new.id,new.text);
      END;
      CREATE TRIGGER IF NOT EXISTS project_document_page_delete AFTER DELETE ON project_document_pages BEGIN
        INSERT INTO project_document_search(project_document_search,rowid,text) VALUES('delete',old.id,old.text);
      END;
      CREATE TABLE IF NOT EXISTS cards(id TEXT PRIMARY KEY,title TEXT NOT NULL,keywords TEXT NOT NULL,text TEXT NOT NULL,cwd TEXT NOT NULL DEFAULT '',enabled INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS lorebooks(id TEXT PRIMARY KEY,title TEXT NOT NULL,cwd TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS lorebook_entries(
        card_id TEXT PRIMARY KEY REFERENCES cards(id) ON DELETE CASCADE,
        book_id TEXT NOT NULL REFERENCES lorebooks(id)
      );
      CREATE INDEX IF NOT EXISTS lorebook_entries_book ON lorebook_entries(book_id);
      CREATE VIRTUAL TABLE IF NOT EXISTS message_search USING fts5(id UNINDEXED,text,tokenize='unicode61 remove_diacritics 2');
      CREATE TRIGGER IF NOT EXISTS messages_ai AFTER INSERT ON messages BEGIN INSERT INTO message_search(id,text) VALUES(new.id,new.text); END;
      CREATE TRIGGER IF NOT EXISTS messages_au AFTER UPDATE OF text ON messages BEGIN DELETE FROM message_search WHERE id=old.id; INSERT INTO message_search(id,text) VALUES(new.id,new.text); END;
    `);
    chmodSync(path.join(directory,'echo.sqlite'),0o600);
    for(const [key,value] of Object.entries({identity:DEFAULT_IDENTITY,profile:DEFAULT_PROFILE,teaching:DEFAULT_TEACHING,voiceId:DEFAULT_VOICE_ID,voiceModel:'eleven_flash_v2_5',transcriptionModel:'scribe_v3',model:'',autoVoice:'false',memorySuggestions:'true'}))
      this.db.prepare('INSERT OR IGNORE INTO settings VALUES(?,?)').run(key,value);
    this.db.prepare("UPDATE messages SET status='interrupted' WHERE status='streaming'").run();
    this.importLegacy();
  }
  get(key){return this.db.prepare('SELECT value FROM settings WHERE key=?').get(key)?.value||'';}
  set(key,value){this.db.prepare('INSERT INTO settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,String(value));}
  importLegacy(){
    if(this.get('legacyImported'))return;
    const file=path.join(this.directory,'sessions.json');
    if(existsSync(file)) {
      const rows=JSON.parse(readFileSync(file,'utf8'));
      if(!Array.isArray(rows))throw Error('Ancien historique invalide : sessions.json est conservé.');
      for(const s of rows)if(typeof s.id==='string'&&typeof s.cwd==='string')this.session(s.id,s.title||'Conversation importée',s.cwd);
    }
    this.set('legacyImported','true');
  }
  conversationGeneration() {
    return this.get('conversationGeneration');
  }
  resetConversations() {
    this.transaction(() => {
      this.db.exec(`DELETE FROM messages;
        DELETE FROM message_search;
        DELETE FROM sessions;
        DELETE FROM settings WHERE key GLOB 'lastReferences:*' OR key GLOB 'lastMemories:*' OR key GLOB 'lastDailyRecap:*';`);
      this.set('conversationGeneration', randomUUID());
    });
  }
  session(id,title,cwd){const now=Date.now();this.db.prepare('INSERT OR IGNORE INTO sessions(id,title,cwd,created,updated) VALUES(?,?,?,?,?)').run(id,title,cwd,now,now);return this.getSession(id);}
  getSession(id){return this.db.prepare('SELECT * FROM sessions WHERE id=?').get(id);}
  getMessages(id){return this.db.prepare('SELECT * FROM messages WHERE session_id=? ORDER BY created,rowid').all(id);}
  recentMessages(id, limit) {
    return this.db.prepare(`SELECT m.role,m.text,a.message_id AS audioId FROM messages m
      LEFT JOIN message_audio a ON a.message_id=m.id
      WHERE m.session_id=? ORDER BY m.created DESC,m.rowid DESC LIMIT ?`)
      .all(id, limit).reverse();
  }
  saveMessageAudio(id, type, bytes) {
    this.db.prepare(`INSERT INTO message_audio (message_id,type,bytes)
      SELECT id,?,? FROM messages WHERE id=?`).run(type, bytes, id);
  }

  messageAudio(session, id) {
    return this.db.prepare(`SELECT a.type,a.bytes FROM message_audio a
      JOIN messages m ON m.id=a.message_id WHERE m.session_id=? AND m.id=?`).get(session, id);
  }
  sessions(){return this.db.prepare('SELECT * FROM sessions ORDER BY updated DESC,rowid DESC').all();}
  rename(id,title){this.db.prepare('UPDATE sessions SET title=?,updated=? WHERE id=?').run(title,Date.now(),id);}
  summary(id,text){this.db.prepare('UPDATE sessions SET summary=?,updated=? WHERE id=?').run(text,Date.now(),id);}
  message(sessionId,role,text,{id=randomUUID(),status='completed'}={}){
    this.db.prepare(`INSERT INTO messages(id,session_id,role,text,status,created) VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET text=excluded.text,status=excluded.status`).run(id,sessionId,role,text,status,Date.now());
    this.db.prepare('UPDATE sessions SET updated=? WHERE id=?').run(Date.now(),sessionId);return id;
  }
  messages(id){return this.db.prepare('SELECT * FROM messages WHERE session_id=? ORDER BY created,rowid').all(id);}
  search(query){const words=query.match(/[\p{L}\p{N}]+/gu)||[];if(!words.length)return [];
    const match=words.map(w=>'"'+w+'"*').join(' AND ');
    return this.db.prepare(`SELECT m.*,s.title,s.cwd FROM message_search f JOIN messages m ON m.id=f.id JOIN sessions s ON s.id=m.session_id WHERE message_search MATCH ? ORDER BY rank LIMIT 100`).all(match);}
  memoryMode() {
    return this.get('memoryMode') === 'review' ? 'review' : 'auto';
  }

  addMemory(text, options) {
    return this.saveMemory(text, options).id;
  }

  saveMemory(text, { scope = 'project', cwd = '', state = 'active', source = '' } = {}) {
    if (!this.#transactionActive) {
      return this.transaction(() => this.saveMemory(text, { scope, cwd, state, source }));
    }
    text = text.trim();
    if (!text || text.length > 3000) throw Error('A memory must be between 1 and 3000 characters.');
    if (!['personal', 'project'].includes(scope) || !['active', 'pending'].includes(state)) {
      throw Error('Invalid memory scope or state.');
    }
    if (scope === 'personal') cwd = '';
    const key = memoryKey(text);
    const id = randomUUID();
    const inserted = this.db.prepare(`INSERT INTO memories (id, scope, cwd, text, state, source, created)
      SELECT ?, ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (
        SELECT 1 FROM memories WHERE scope = ? AND cwd = ? AND memory_key(text) = ?
      ) RETURNING id`).get(id, scope, cwd, text, state, source, Date.now(), scope, cwd, key);
    if (inserted) return { id, changed: true };
    const existing = this.db.prepare(`SELECT id, state FROM memories
      WHERE scope = ? AND cwd = ? AND memory_key(text) = ?
      ORDER BY (state = 'active') DESC, created, rowid LIMIT 1`).get(scope, cwd, key);
    if (state === 'active' && existing.state === 'pending') {
      const { changes } = this.db.prepare("UPDATE memories SET state = 'active' WHERE id = ? AND state = 'pending'").run(existing.id);
      return { id: existing.id, changed: Boolean(changes) };
    }
    return { id: existing.id, changed: false };
  }

  memories(cwd,{pending=false}={}){return this.db.prepare("SELECT * FROM memories WHERE state=? AND (scope='personal' OR cwd=?) ORDER BY created DESC,rowid DESC").all(pending?'pending':'active',cwd);}
  otherProjectMemories(cwd) {
    return this.db.prepare(`SELECT * FROM memories WHERE state='active' AND scope='project' AND cwd<>?
      ORDER BY created DESC,rowid DESC LIMIT 300`).all(cwd);
  }
  otherProjectReferences(cwd) {
    return this.db.prepare(`SELECT * FROM cards WHERE cwd<>'' AND cwd<>? AND enabled=1
      AND id NOT LIKE 'vision-%' ORDER BY rowid DESC LIMIT 300`).all(cwd);
  }
  memory(id){return this.db.prepare('SELECT * FROM memories WHERE id=?').get(id);}
  approve(id){this.db.prepare("UPDATE memories SET state='active' WHERE id=?").run(id);}
  editMemory(id, text) {
    text = text.trim();
    if (!text || text.length > 3000) throw Error('A memory must be between 1 and 3000 characters.');
    const { changes } = this.db.prepare(`UPDATE memories AS current SET text = ?
      WHERE id = ? AND NOT EXISTS (
        SELECT 1 FROM memories AS other WHERE other.id <> current.id
          AND other.scope = current.scope AND other.cwd = current.cwd AND memory_key(other.text) = ?
      )`).run(text, id, memoryKey(text));
    if (!changes && this.memory(id)) throw Error('A memory with that wording already exists in this scope.');
  }
  forget(id){this.db.prepare('DELETE FROM memories WHERE id=?').run(id);}
  saveProjectDocument(cwd, id, document, source) {
    const { pages, text, ...metadata } = document;
    this.db.prepare(`INSERT INTO project_documents VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET source=excluded.source,updated=excluded.updated`)
      .run(id, cwd, JSON.stringify({ ...metadata, pageCount: pages.length }), source, Date.now());
    const insert = this.db.prepare('INSERT OR IGNORE INTO project_document_pages(document_id,page,text) VALUES(?,?,?)');
    pages.forEach((page, index) => { if (page) insert.run(id, index + 1, page); });
  }

  projectDocumentContext(cwd, query, recentSources) {
    const words = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || [])].slice(0, 16);
    const match = words.map(word => `"${word}"`).join(' OR ');
    const rows = match ? this.db.prepare(`SELECT d.id,d.data,p.page,
      substr(snippet(project_document_search,0,'','',' … ',75),1,1800) AS text
      FROM project_document_search JOIN project_document_pages p ON p.id=project_document_search.rowid
      JOIN project_documents d ON d.id=p.document_id
      WHERE project_document_search MATCH ? AND d.cwd=? ORDER BY rank LIMIT 6`).all(match, cwd) : [];
    if (!rows.length) {
      const documents = this.projectDocuments(cwd);
      const named = documents.find(doc => words.some(word => word !== 'rapport' && word !== 'report' &&
        doc.name.toLowerCase().includes(word)));
      const generic = /\b(?:pdf|rapport|report|document|annexe|appendix)\b/i.test(query);
      const recent = named || documents.find(doc => recentSources.includes(doc.source)) || (generic && documents[0]);
      if (recent) rows.push(...this.db.prepare(`SELECT d.id,d.data,p.page,substr(p.text,1,1800) AS text
        FROM project_document_pages p JOIN project_documents d ON d.id=p.document_id
        WHERE d.id=? ORDER BY p.page LIMIT 3`).all(recent.id));
    }
    return rows.map(({ id, data, page, text }) => ({ id, name: JSON.parse(data).name, page, text }));
  }

  projectDocumentPages(cwd, id, first, last) {
    return this.db.prepare(`SELECT p.page,substr(p.text,1,24000) AS text
      FROM project_document_pages p JOIN project_documents d ON d.id=p.document_id
      WHERE d.cwd=? AND d.id=? AND p.page BETWEEN ? AND ? ORDER BY p.page`).all(cwd, id, first, last);
  }

  projectDocuments(cwd) {
    return this.db.prepare('SELECT id,data,source FROM project_documents WHERE cwd=? ORDER BY updated DESC,rowid DESC LIMIT 100')
      .all(cwd).map(row => ({ id: row.id, source: row.source, ...JSON.parse(row.data) }));
  }

  forgetProjectDocument(cwd, id) {
    return Boolean(this.db.prepare('DELETE FROM project_documents WHERE cwd=? AND id=?').run(cwd, id).changes);
  }

  cards(cwd){return this.db.prepare("SELECT * FROM cards WHERE cwd='' OR cwd=? ORDER BY rowid DESC").all(cwd);}
  card(id){return this.db.prepare('SELECT * FROM cards WHERE id=?').get(id);}
  saveCard({id=randomUUID(),title,keywords='',text,cwd='',enabled=1}){
    if(!title.trim()||!text.trim()||text.length>16000)throw Error('Fiche invalide : titre et contenu requis, 16000 caractères maximum.');
    this.db.prepare(`INSERT INTO cards VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,keywords=excluded.keywords,text=excluded.text,cwd=excluded.cwd,enabled=excluded.enabled`).run(id,title,keywords,text,cwd,Number(!!enabled));return id;
  }
  deleteCard(id){this.db.prepare('DELETE FROM cards WHERE id=?').run(id);}
  transaction(action) {
    this.db.exec('BEGIN IMMEDIATE');
    this.#transactionActive = true;
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    } finally {
      this.#transactionActive = false;
    }
  }
  lorebooks(cwd) {
    return this.db.prepare("SELECT * FROM lorebooks WHERE cwd='' OR cwd=? ORDER BY rowid").all(cwd);
  }
  loreEntries(bookId) {
    return this.db.prepare('SELECT cards.* FROM lorebook_entries JOIN cards ON cards.id=card_id WHERE book_id=? ORDER BY cards.rowid').all(bookId);
  }
  isLoreEntry(id) {
    return Boolean(this.db.prepare('SELECT 1 FROM lorebook_entries WHERE card_id=?').get(id));
  }
  activateLorebook(book, cwd) {
    const { title, scope } = bookDetails(book);
    if (!Array.isArray(book.entries) || !book.entries.length || book.entries.length > 50) {
      throw Error('A lorebook must contain 1 to 50 entries.');
    }
    const entries = book.entries.map(loreEntry);
    const project = scope === 'personal' ? '' : cwd;
    const id = randomUUID();
    return this.transaction(() => {
      this.db.prepare('INSERT INTO lorebooks VALUES(?,?,?)').run(id, title, project);
      for (const entry of entries) {
        const cardId = this.saveCard({ ...entry, keywords: entry.keywords.join(','), cwd: project });
        this.db.prepare('INSERT INTO lorebook_entries VALUES(?,?)').run(cardId, id);
      }
      return id;
    });
  }
  visibleLorebook(id, cwd) {
    const book = this.db.prepare("SELECT * FROM lorebooks WHERE id=? AND (cwd='' OR cwd=?)").get(id, cwd);
    if (!book) throw Error('Lorebook is unavailable in this project.');
    return book;
  }
  editLorebook(id, cwd, details) {
    const { title, scope } = bookDetails(details);
    const project = scope === 'personal' ? '' : cwd;
    this.transaction(() => {
      this.visibleLorebook(id, cwd);
      this.db.prepare('UPDATE lorebooks SET title=?,cwd=? WHERE id=?').run(title, project, id);
      this.db.prepare('UPDATE cards SET cwd=? WHERE id IN (SELECT card_id FROM lorebook_entries WHERE book_id=?)').run(project, id);
    });
  }
  removeLorebook(id, cwd) {
    this.transaction(() => {
      this.visibleLorebook(id, cwd);
      this.db.prepare('DELETE FROM cards WHERE id IN (SELECT card_id FROM lorebook_entries WHERE book_id=?)').run(id);
      this.db.prepare('DELETE FROM lorebooks WHERE id=?').run(id);
    });
  }
  changeLoreEntry(id, cwd, value) {
    const entry = value === undefined ? undefined : loreEntry(value);
    this.transaction(() => {
      const card = this.card(id);
      if (!card || !this.isLoreEntry(id) || (card.cwd && card.cwd !== cwd)) {
        throw Error('Lorebook entry is unavailable in this project.');
      }
      if (entry) this.saveCard({ ...card, ...entry, keywords: entry.keywords.join(',') });
      else this.deleteCard(id);
    });
  }
  close(){this.db.close();}
}
