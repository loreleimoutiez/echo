import {EventEmitter} from 'node:events';
import {spawn} from 'node:child_process';
import {createInterface} from 'node:readline';

export class Codex extends EventEmitter {
  constructor({command='codex',env=process.env,timeout=90000}={}) {
    super();this.command=command;this.env=env;this.timeout=timeout;this.pending=new Map();this.seq=0;this.ready=null;this.current=null;this.child=null;this.closing=false;
  }
  send(value){if(!this.child?.stdin.writable)throw Error('Codex est déconnecté.');this.child.stdin.write(JSON.stringify(value)+'\n');}
  rpc(method,params={}){
    return new Promise((resolve,reject)=>{
      const id=++this.seq;
      const timer=setTimeout(()=>{this.pending.delete(id);reject(Error(`Codex : délai dépassé (${method}).`));},this.timeout);
      this.pending.set(id,{resolve:value=>{clearTimeout(timer);resolve(value)},reject:error=>{clearTimeout(timer);reject(error)}});
      try{this.send({id,method,params})}catch(e){this.pending.get(id).reject(e);this.pending.delete(id)}
    });
  }
  async connect(){
    if(this.ready)return this.ready;
    this.closing=false;
    this.ready=(async()=>{
      const child=spawn(this.command,['app-server','--stdio'],{env:this.env,stdio:['pipe','pipe','pipe']});this.child=child;
      child.stderr.on('data',()=>{});
      child.stdin.on('error',()=>{});
      let failed=false;
      const fail=error=>{if(failed)return;failed=true;this.ready=null;for(const p of this.pending.values())p.reject(error);this.pending.clear();this.finish(error);if(!this.closing)this.emit('fault',error);};
      child.on('error',e=>fail(Error(e.code==='ENOENT'?'Codex CLI introuvable. Installez-le et lancez codex login.':e.message)));
      child.on('exit',()=>fail(Error('Connexion Codex fermée. Vous pouvez réessayer.')));
      createInterface({input:child.stdout}).on('line',line=>{let m;try{m=JSON.parse(line)}catch{return}this.handle(m)});
      await this.rpc('initialize',{clientInfo:{name:'echo_tui',title:'Echo',version:'0.2.0'},capabilities:null});
      this.send({method:'initialized',params:{}});
    })();
    try{await this.ready}catch(e){this.ready=null;this.child?.kill();throw e}
  }
  handle(m){
    if(!m||typeof m!=='object')return;
    if(m.id!==undefined&&m.method){
      // Fail closed for interactive tool/approval requests until the TUI supports them.
      this.send({id:m.id,error:{code:-32601,message:'Echo est en lecture seule ; cette interaction est indisponible.'}});return;
    }
    if(m.id!==undefined){const p=this.pending.get(m.id);this.pending.delete(m.id);if(p)m.error?p.reject(Error(m.error.message)):p.resolve(m.result);return;}
    const p=m.params||{};const c=this.current;
    if(!c||p.threadId&&p.threadId!==c.threadId)return;
    if(m.method==='turn/started')c.turnId=p.turn.id;
    if(m.method==='item/agentMessage/delta'){
      const id=p.itemId||'message';c.chunks.set(id,(c.chunks.get(id)||'')+(p.delta||''));c.onDelta?.([...c.chunks.values()].join('\n\n'));
    }
    if(m.method==='item/completed'&&p.item?.type==='agentMessage'){
      c.chunks.set(p.item.id,p.item.text);if(p.item.phase==='final_answer')c.final=p.item.text;
      c.onDelta?.([...c.chunks.values()].join('\n\n'));
    }
    if(m.method==='item/started'&&p.item?.type==='commandExecution')this.emit('activity','Lecture du projet…');
    if(m.method==='turn/completed'){
      const status=p.turn.status;
      this.finish(status==='failed'?Error(p.turn.error?.message||'Échec Codex.'):null,{status,text:c.final||[...c.chunks.values()].join('\n\n')});
    }
    if(m.method==='error'&&!p.willRetry)this.finish(Error(p.error?.message||'Erreur Codex.'));
  }
  finish(error,result){const c=this.current;if(!c)return;this.current=null;clearTimeout(c.timer);if(error){error.partial=[...c.chunks.values()].join('\n\n');c.reject(error)}else c.resolve(result);}
  async thread({id,cwd,instructions,model}){
    await this.connect();const params={cwd,approvalPolicy:'never',sandbox:'read-only',developerInstructions:instructions,...(model?{model}:{})};
    const r=await this.rpc(id?'thread/resume':'thread/start',id?{threadId:id,excludeTurns:true,...params}:params);return r.thread;
  }
  async turn(threadId,text,onDelta){
    if(this.current)throw Error('Une réponse est déjà en cours.');
    await this.connect();
    let resolve,reject;const result=new Promise((a,b)=>{resolve=a;reject=b});
    // Attach a handler immediately: a transport error can occur before turn/start resolves.
    result.catch(()=>{});
    this.current={threadId,turnId:null,chunks:new Map(),onDelta,resolve,reject,timer:setTimeout(()=>{
      this.interrupt().catch(()=>{});this.finish(Error('La réponse a dépassé 15 minutes.'));this.child?.kill();
    },900000)};
    try{const r=await this.rpc('turn/start',{threadId,input:[{type:'text',text}]});if(this.current){this.current.turnId=r.turn.id;if(this.current.stopRequested)await this.interrupt();}}catch(e){this.finish(e)}
    return result;
  }
  async interrupt(){const c=this.current;if(c)c.stopRequested=true;if(c?.turnId)await this.rpc('turn/interrupt',{threadId:c.threadId,turnId:c.turnId});}
  async list(cursor){await this.connect();return this.rpc('thread/list',{limit:30,...(cursor?{cursor}:{}),sortKey:'updated_at',sortDirection:'desc'});}
  async models(){await this.connect();return this.rpc('model/list',{});}
  async history(threadId){
    await this.connect();const items=[];let cursor;
    do{const page=await this.rpc('thread/items/list',{threadId,limit:100,sortDirection:'asc',...(cursor?{cursor}:{})});items.push(...page.data.map(entry=>entry.item));cursor=page.nextCursor;}while(cursor);
    return items.filter(i=>i.type==='userMessage'||i.type==='agentMessage').map(i=>({id:i.id,role:i.type==='userMessage'?'user':'assistant',text:i.type==='userMessage'?i.content.filter(c=>c.type==='text').map(c=>c.text).join('\n'):i.text}));
  }
  close(signal){this.closing=true;this.finish(Error('Echo fermé.'));for(const p of this.pending.values())p.reject(Error('Echo fermé.'));this.pending.clear();this.child?.kill(signal);this.ready=null;}
}
