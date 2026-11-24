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

export class Store {
  constructor(directory) {
    this.directory=directory;
    mkdirSync(directory,{recursive:true,mode:0o700});chmodSync(directory,0o700);
    this.db=new DatabaseSync(path.join(directory,'echo.sqlite'));
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(id TEXT PRIMARY KEY,title TEXT NOT NULL,cwd TEXT NOT NULL,summary TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL,updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS messages(id TEXT PRIMARY KEY,session_id TEXT NOT NULL REFERENCES sessions(id),role TEXT NOT NULL,text TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'completed',created INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS messages_session ON messages(session_id,created);
      CREATE TABLE IF NOT EXISTS memories(id TEXT PRIMARY KEY,scope TEXT NOT NULL,cwd TEXT NOT NULL DEFAULT '',text TEXT NOT NULL,state TEXT NOT NULL,source TEXT NOT NULL DEFAULT '',created INTEGER NOT NULL);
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
        DELETE FROM settings WHERE key GLOB 'lastReferences:*' OR key GLOB 'lastMemories:*';`);
      this.set('conversationGeneration', randomUUID());
    });
  }
  session(id,title,cwd){const now=Date.now();this.db.prepare('INSERT OR IGNORE INTO sessions(id,title,cwd,created,updated) VALUES(?,?,?,?,?)').run(id,title,cwd,now,now);return this.getSession(id);}
  getSession(id){return this.db.prepare('SELECT * FROM sessions WHERE id=?').get(id);}
  getMessages(id){return this.db.prepare('SELECT * FROM messages WHERE session_id=? ORDER BY created,rowid').all(id);}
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
  addMemory(text,{scope='project',cwd='',state='active',source=''}={}){
    text=text.trim();if(!text||text.length>3000)throw Error('Un souvenir doit contenir entre 1 et 3000 caractères.');
    if(!['personal','project'].includes(scope)||!['active','pending'].includes(state))throw Error('Type de mémoire invalide.');
    if(scope==='personal')cwd='';
    const old=this.db.prepare('SELECT id FROM memories WHERE text=? AND scope=? AND cwd=?').get(text,scope,cwd);if(old)return old.id;
    const id=randomUUID();this.db.prepare('INSERT INTO memories VALUES(?,?,?,?,?,?,?)').run(id,scope,cwd,text,state,source,Date.now());return id;
  }
  memories(cwd,{pending=false}={}){return this.db.prepare("SELECT * FROM memories WHERE state=? AND (scope='personal' OR cwd=?) ORDER BY created DESC,rowid DESC").all(pending?'pending':'active',cwd);}
  memory(id){return this.db.prepare('SELECT * FROM memories WHERE id=?').get(id);}
  approve(id){this.db.prepare("UPDATE memories SET state='active' WHERE id=?").run(id);}
  editMemory(id,text){if(!text.trim()||text.length>3000)throw Error('Souvenir invalide.');this.db.prepare('UPDATE memories SET text=? WHERE id=?').run(text.trim(),id);}
  forget(id){this.db.prepare('DELETE FROM memories WHERE id=?').run(id);}
  cards(cwd){return this.db.prepare("SELECT * FROM cards WHERE cwd='' OR cwd=? ORDER BY rowid DESC").all(cwd);}
  card(id){return this.db.prepare('SELECT * FROM cards WHERE id=?').get(id);}
  saveCard({id=randomUUID(),title,keywords='',text,cwd='',enabled=1}){
    if(!title.trim()||!text.trim()||text.length>16000)throw Error('Fiche invalide : titre et contenu requis, 16000 caractères maximum.');
    this.db.prepare(`INSERT INTO cards VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,keywords=excluded.keywords,text=excluded.text,cwd=excluded.cwd,enabled=excluded.enabled`).run(id,title,keywords,text,cwd,Number(!!enabled));return id;
  }
  deleteCard(id){this.db.prepare('DELETE FROM cards WHERE id=?').run(id);}
  transaction(action) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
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
