import path from 'node:path';
import {stat,realpath,readFile,writeFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {buildContext,visibleResponse,responseState} from './context.mjs';
export class Engine {
  constructor(store,codex){this.store=store;this.codex=codex;this.session=null;this.cwd=process.cwd();this.busy=false;this.lastContext=null;}
  async project(directory){const cwd=await realpath(path.resolve(directory));if(!(await stat(cwd)).isDirectory())throw Error('Ce chemin ne désigne pas un dossier.');this.cwd=cwd;this.session=null;this.store.set('lastProject',cwd);return cwd;}
  async select(id){
    if(this.busy)throw Error('Attendez la fin de la réponse.');
    const session=this.store.getSession(id);if(!session)throw Error('Conversation introuvable.');
    // Fetch before switching: an unavailable remote history must not erase the local transcript.
    const existing=this.store.getMessages(id);
    let warning='';
    if(!existing.length){try{const items=await this.codex.history(id);for(const item of items)this.store.message(id,item.role,visibleResponse(item.text,true),{id:item.id});}catch(e){warning='Historique distant indisponible : '+e.message;}}
    this.session=session;this.cwd=session.cwd;return {session,messages:this.store.getMessages(id),warning};
  }
  newConversation(){if(this.busy)throw Error('Attendez la fin de la réponse.');this.session=null;}
  async send(text,{oral=false,onDelta=()=>{},onSession=()=>{}}={}){
    if(this.busy)throw Error('Une réponse est déjà en cours.');if(!text.trim()||text.length>40000)throw Error('Message invalide (40000 caractères maximum).');
    this.busy=true;this.cancelled=false;let userId,assistantId,lastSaved=0;this.idle=new Promise(resolve=>{this.resolveIdle=resolve});
    try{
      await this.projectExists();
      const current=this.session||{cwd:this.cwd,summary:''};this.lastContext=buildContext(this.store,current,text,{oral});
      const thread=await this.codex.thread({id:this.session?.id,cwd:this.cwd,instructions:this.lastContext.instructions,model:this.store.get('model')});
      if(this.cancelled)throw Error('Envoi interrompu.');
      this.session=this.store.session(thread.id,text.trim().slice(0,65),this.cwd);onSession(this.session);
      userId=this.store.message(this.session.id,'user',text);assistantId=randomUUID();
      const result=await this.codex.turn(this.session.id,text,raw=>{
        const visible=visibleResponse(raw);if(Date.now()-lastSaved>750){this.store.message(this.session.id,'assistant',visible,{id:assistantId,status:'streaming'});lastSaved=Date.now();}onDelta(visible);
      });
      const visible=visibleResponse(result.text,true);this.store.message(this.session.id,'assistant',visible,{id:assistantId,status:result.status});
      if(result.status==='completed'){
        const state=responseState(result.text);
        if(state?.summary!==null&&state?.summary!==undefined)this.store.summary(this.session.id,state.summary);
        if(this.store.get('memorySuggestions')==='true')for(const m of state?.memories||[])this.store.addMemory(m.text,{scope:m.scope,cwd:this.cwd,state:this.store.memoryMode()==='auto'?'active':'pending',source:assistantId});
      }
      this.session=this.store.getSession(this.session.id);return {...result,text:visible,userId,assistantId};
    }catch(e){if(assistantId){const partial=visibleResponse(e.partial||'',true);this.store.message(this.session.id,'assistant',partial||'La réponse a échoué : '+e.message,{id:assistantId,status:'failed'});}throw e;}finally{this.busy=false;this.resolveIdle?.();}
  }
  async interrupt(){this.cancelled=true;await this.codex.interrupt();}
  async projectExists(){if(!(await stat(this.cwd)).isDirectory())throw Error('Dossier de projet introuvable. Choisissez-en un autre.');}
  async importThread(thread){if(this.busy)throw Error('Attendez la fin de la réponse.');this.store.session(thread.id,thread.name||thread.preview?.slice(0,70)||thread.id,thread.cwd||this.cwd);return this.select(thread.id);}
  async attach(filename){const file=await realpath(path.resolve(this.cwd,filename));const info=await stat(file);if(!info.isFile()||info.size>16000)throw Error('Choisissez un fichier texte de 16 Ko maximum.');const text=await readFile(file,'utf8');if(text.includes('\0'))throw Error('Ce fichier ne semble pas être du texte.');return this.store.saveCard({title:path.basename(file),keywords:path.basename(file).split('.')[0],text,cwd:this.cwd});}
  async exportConversation(filename){if(!this.session)throw Error('Aucune conversation sélectionnée.');const file=path.resolve(filename);const s=this.session;const text=`# ${s.title}\n\nProjet : ${s.cwd}\n\n`+this.store.getMessages(s.id).map(m=>`## ${m.role==='user'?'Vous':'Echo'}${m.status==='completed'?'':` (${m.status})`}\n\n${m.text}`).join('\n\n');await writeFile(file,text,{encoding:'utf8',flag:'wx',mode:0o600});return file;}
}
