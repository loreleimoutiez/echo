import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {Codex} from '../src/codex.mjs';

test('Codex transport initializes, resumes read-only, streams final response and paginates history',async t=>{
 const dir=mkdtempSync(path.join(tmpdir(),'echo-protocol-'));const fake=path.join(dir,'codex');
 writeFileSync(fake,`#!/usr/bin/env node
const rl=require('node:readline').createInterface({input:process.stdin});
const send=m=>process.stdout.write(JSON.stringify(m)+'\\n');let initialized=false;
rl.on('line',line=>{const m=JSON.parse(line);if(m.id===undefined)return;
if(m.method==='initialize'){initialized=true;send({id:m.id,result:{}});return;}
if(!initialized)throw Error('Missing initialize');
if(m.method==='thread/start'||m.method==='thread/resume'){
if(m.params.sandbox!=='read-only'||m.params.approvalPolicy!=='never')throw Error('unsafe configuration');
send({id:m.id,result:{thread:{id:'thread'}}});return;}
if(m.method==='thread/items/list'){
const item=m.params.cursor?{type:'agentMessage',id:'a',text:'Réponse'}:{type:'userMessage',id:'u',content:[{type:'text',text:'Question'}]};
send({id:m.id,result:{data:[{item}],nextCursor:m.params.cursor?null:'page-2'}});return;}
if(m.method==='turn/start'){
send({id:m.id,result:{turn:{id:'turn'}}});
send({method:'turn/started',params:{threadId:'thread',turn:{id:'turn'}}});
send({method:'item/agentMessage/delta',params:{threadId:'thread',itemId:'comment',delta:'Je réfléchis…'}});
send({method:'item/completed',params:{threadId:'thread',item:{type:'agentMessage',id:'final',text:'Réponse finale',phase:'final_answer'}}});
send({method:'turn/completed',params:{threadId:'thread',turn:{id:'turn',status:'completed'}}});return;}
send({id:m.id,result:{data:[],nextCursor:null}});
});`,{mode:0o755});
 const codex=new Codex({command:fake,timeout:2000});t.after(()=>{codex.close();rmSync(dir,{recursive:true,force:true})});
 const thread=await codex.thread({cwd:dir,instructions:'Echo'});assert.equal(thread.id,'thread');
 await codex.thread({id:thread.id,cwd:dir,instructions:'Profil mis à jour'});
 const chunks=[];const result=await codex.turn(thread.id,'Bonjour',text=>chunks.push(text));assert.equal(result.text,'Réponse finale');assert.match(chunks[0],/réfléchis/);
 const history=await codex.history('thread');assert.deepEqual(history.map(x=>x.role),['user','assistant']);assert.equal(history[1].text,'Réponse');
});

test('missing Codex fails promptly without leaving pending requests',async()=>{
 const codex=new Codex({command:'/no/such/echo-codex',timeout:200});
 try{await assert.rejects(codex.connect(),/introuvable/);assert.equal(codex.pending.size,0);}finally{codex.close()}
});
