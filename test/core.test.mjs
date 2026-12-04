import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,writeFileSync,readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Store} from '../src/store.mjs';
import {buildContext,visibleResponse,responseState,safeText} from '../src/context.mjs';
import {Engine} from '../src/engine.mjs';

function fixture(t){const dir=mkdtempSync(path.join(tmpdir(),'echo-test-'));const store=new Store(dir);t.after(()=>{try{store.close()}catch{}rmSync(dir,{recursive:true,force:true})});return {dir,store};}

test('persistent identity, transcript search and scoped memory survive restart',t=>{
 const {store,dir}=fixture(t);store.session('a','Architecture',dir);store.set('identity','Un partenaire pédagogue.');
 store.message('a','user','Comprendre les décisions de déploiement',{id:'user'});
 store.message('a','assistant','Réponse provisoire',{id:'reply',status:'streaming'});
 const personal=store.addMemory('Préférer les exemples.',{scope:'personal'});
 store.addMemory('Infrastructure A',{cwd:dir,scope:'project'});
 store.addMemory('Infrastructure B',{cwd:'/other',scope:'project'});
 const proposed=store.addMemory('À approuver',{cwd:dir,state:'pending',source:'user'});
 assert.equal(store.memories(dir).length,2);assert.equal(store.memories('/other').length,2);
 assert.equal(store.search('decisions de deploiement')[0].session_id,'a');
 assert.equal(store.search('???').length,0);assert.equal(store.search('"déploiement" OR --')[0]?.id,undefined);
 store.close();const reopened=new Store(dir);
 try{
 assert.equal(reopened.get('identity'),'Un partenaire pédagogue.');assert.equal(reopened.getMessages('a')[1].status,'interrupted');
 reopened.approve(proposed);assert.equal(reopened.memories(dir).length,3);
 reopened.editMemory(personal,'Préférer un exemple détaillé.');assert.match(reopened.memory(personal).text,/détaillé/);
 reopened.forget(personal);assert.equal(reopened.memories(dir).length,2);
 }finally{reopened.close()}
});

test('legacy sessions migrate once and keep original data',t=>{
 const dir=mkdtempSync(path.join(tmpdir(),'echo-legacy-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const original=JSON.stringify([{id:'legacy',title:'Contexte',cwd:dir}]);writeFileSync(path.join(dir,'sessions.json'),original);
 let store=new Store(dir);assert.equal(store.sessions().length,1);store.close();store=new Store(dir);assert.equal(store.sessions().length,1);store.close();assert.equal(readFileSync(path.join(dir,'sessions.json'),'utf8'),original);
});

test('context applies identity, profile, teaching, approved memory and triggered reference cards',t=>{
 const {store,dir}=fixture(t);store.set('identity','Identité personnalisée');store.set('profile','Profil personnalisé');store.set('teaching','Pédagogie personnalisée');
 store.addMemory('Utiliser SQLite',{cwd:dir});store.addMemory('secret autre projet',{cwd:'/elsewhere'});store.addMemory('non approuvé',{cwd:dir,state:'pending'});
 store.saveCard({title:'Base',keywords:'base, données',text:'Document pertinent',cwd:dir});store.saveCard({title:'Hors sujet',keywords:'astronomie',text:'Ne pas inclure',cwd:dir});
 const ctx=buildContext(store,{cwd:dir,summary:'Résumé de travail'},'Parlons des données',{oral:true});
 for(const part of ['Identité personnalisée','Profil personnalisé','Pédagogie personnalisée','Utiliser SQLite','Document pertinent','Résumé de travail','MODE ORAL'])assert.ok(ctx.instructions.includes(part),part);
 for(const part of ['secret autre projet','non approuvé','Ne pas inclure'])assert.ok(!ctx.instructions.includes(part),part);
});

test('hidden response state is never leaked during partial streaming and rejects invalid memory entries',()=>{
 const marker='<echo_state>';for(let i=1;i<=marker.length;i++)assert.equal(visibleResponse('Bonjour'+marker.slice(0,i)),'Bonjour');
 const raw='Bonjour\n<echo_state>{"summary":"Décision A","memories":[{"scope":"personal","text":"Préférence"},{"scope":"wrong","text":"rejet"}]}</echo_state>';
 assert.equal(visibleResponse(raw,true),'Bonjour');assert.equal(responseState(raw).memories.length,1);
 assert.equal(responseState('hi<echo_state>oops</echo_state>'),null);assert.equal(safeText('\x1b[31mBonjour\x1b[0m'),'Bonjour');
});

test('engine stores one user message, hides protocol state, proposes memory and reapplies changes on resume',async t=>{
 const {store,dir}=fixture(t);const calls=[];
 store.set('memoryMode','review');
 const raw='Une explication concrète.<echo_state>{"summary":"Nous avons choisi SQLite.","memories":[{"scope":"project","text":"Le projet utilise SQLite."}]}</echo_state>';
 const codex={thread:async params=>{calls.push(params);return {id:params.id||'thread-test'}},turn:async(id,text,delta)=>{delta(raw.slice(0,40));delta(raw);return {status:'completed',text:raw}},history:async()=>{throw Error('Should use local history')}};
 const engine=new Engine(store,codex);await engine.project(dir);const result=await engine.send('Explique SQLite');
 assert.equal(result.text,'Une explication concrète.');assert.equal(store.getMessages('thread-test').length,2);
 assert.equal(store.memories(dir).length,0);assert.equal(store.memories(dir,{pending:true}).length,1);
 assert.equal(store.getSession('thread-test').summary,'Nous avons choisi SQLite.');
 store.approve(store.memories(dir,{pending:true})[0].id);store.set('identity','Nouvelle identité');
 const resumed=await engine.select('thread-test');assert.equal(resumed.messages.length,2);
 await engine.send('Et ensuite ?');assert.equal(calls[1].id,'thread-test');assert.match(calls[1].instructions,/Nouvelle identité/);assert.match(calls[1].instructions,/Le projet utilise SQLite/);
 const target=path.join(dir,'export.md');await engine.exportConversation(target);assert.ok(!readFileSync(target,'utf8').includes('<echo_state>'));await assert.rejects(engine.exportConversation(target),/EEXIST/);
});

test('failed streams retain partial answers and reject concurrent sends',async t=>{
 const {store,dir}=fixture(t);let release;
 const codex={thread:async()=>({id:'thread'}),turn:async(id,text,delta)=>{delta('Réponse partielle');await new Promise(resolve=>{release=resolve});const e=Error('Déconnexion');e.partial='Réponse partielle';throw e;}};
 const engine=new Engine(store,codex);await engine.project(dir);const sending=engine.send('Bonjour');
 while(!release)await new Promise(resolve=>setImmediate(resolve));
 await assert.rejects(engine.send('Encore'),/déjà en cours/);release();await assert.rejects(sending,/Déconnexion/);
 assert.equal(engine.busy,false);const messages=store.getMessages('thread');assert.equal(messages.length,2);assert.equal(messages[1].text,'Réponse partielle');assert.equal(messages[1].status,'failed');
});

test('memory writes and edits guard against normalized duplicates within the same scope', t => {
 const {store,dir}=fixture(t);
 assert.equal(store.memoryMode(),'auto');
 const proposed=store.addMemory('Préférer les exemples.',{scope:'personal',state:'pending'});
 const saved=store.saveMemory('  PRÉFÉRER   les exemples  ',{scope:'personal',cwd:dir});
 assert.deepEqual(saved,{id:proposed,changed:true});
 assert.equal(store.memory(proposed).state,'active');
 assert.equal(store.saveMemory('Préférer les exemples!',{scope:'personal'}).changed,false);
 const distinct=store.addMemory('Préférer les résumés.',{scope:'personal'});
 assert.throws(()=>store.editMemory(distinct,'Préférer les exemples !'),/already exists/);
 const project=store.addMemory('Préférer les exemples.',{scope:'project',cwd:dir});
 const other=store.addMemory('Préférer les exemples.',{scope:'project',cwd:'/other'});
 assert.notEqual(project,proposed);
 assert.notEqual(project,other);
});
