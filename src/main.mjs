#!/usr/bin/env node
import {parseArgs} from 'node:util';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {existsSync,mkdtempSync,rmSync,openSync,writeSync,closeSync,readFileSync,mkdirSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {EventEmitter} from 'node:events';
import {spawnSync} from 'node:child_process';
import {Store} from './store.mjs';
import {Codex} from './codex.mjs';
import {Audio,audioDoctor} from './audio.mjs';
import {Engine} from './engine.mjs';
import {createUI} from './ui.mjs';

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
for(const name of ['.env.local','.env']){const file=path.join(root,name);if(existsSync(file))process.loadEnvFile(file);}
delete process.env.ECHO_CHAT_API_KEY;
process.umask(0o077);
let args;
try{args=parseArgs({options:{help:{type:'boolean',short:'h'},demo:{type:'boolean'},doctor:{type:'boolean'},project:{type:'string',short:'p'},resume:{type:'string',short:'r'}}}).values;}catch(e){console.error(e.message);process.exit(2);}
if(args.help){console.log(`Echo — partenaire de travail dans le terminal

npm start                         ouvrir Echo
npm start -- --project /chemin     choisir un projet
npm start -- --resume ID           reprendre une conversation Echo
npm run demo                      interface de démonstration sans réseau ni micro
npm run doctor                    diagnostic local sans requête facturée

Ctrl-S envoyer · F2 historique · F3 mémoire · F4 construire Echo
F5 projets · F6 message vocal · F7 écouter · F8 appel · F9 stop · F10 aide

Les appels distants sont déclenchés uniquement par vos actions.`);process.exit(0);}
if(args.doctor){const d=audioDoctor();const c=spawnSync('codex',['--version'],{encoding:'utf8'});console.log(JSON.stringify({codex:c.status===0?c.stdout.trim():'introuvable',node:process.version,elevenlabs:d.key?'clé chargée':'clé absente',ffmpeg:d.micro,ffplay:d.player,dataDirectory:process.env.ECHO_DATA_DIR||path.join(root,'.data')},null,2));process.exit(0);}
if(!process.stdin.isTTY||!process.stdout.isTTY){console.error('Echo nécessite un terminal interactif. Lancez npm start depuis votre terminal.');process.exit(2);}
let store,ui,temporary,lockfile,ownsLock=false;
function release(){if(lockfile&&ownsLock){try{unlinkSync(lockfile)}catch{}lockfile=null;ownsLock=false;}}
process.on('exit',release);
try{
  const directory=args.demo?(temporary=mkdtempSync(path.join(tmpdir(),'echo-demo-'))):(process.env.ECHO_DATA_DIR||path.join(root,'.data'));
  mkdirSync(directory,{recursive:true,mode:0o700});
  lockfile=path.join(directory,'echo.lock');
  if(existsSync(lockfile)){
    const pid=Number(readFileSync(lockfile,'utf8'));let running=true;
    try{if(!Number.isInteger(pid)||pid<1)running=false;else process.kill(pid,0);}catch(e){if(e.code==='ESRCH')running=false;}
    if(running){lockfile=null;throw Error('Echo est déjà ouvert. Fermez l’autre instance avant de continuer.');}
    unlinkSync(lockfile);
  }
  const fd=openSync(lockfile,'wx',0o600);ownsLock=true;writeSync(fd,String(process.pid));closeSync(fd);
  store=new Store(directory);
  let codex;
  if(args.demo){
    codex=new EventEmitter();codex.thread=async options=>({id:options.id||'demo-session'});codex.history=async()=>[];codex.list=async()=>({data:[],nextCursor:null});codex.models=async()=>({data:[{id:'demo',model:'demo',displayName:'Démonstration'}]});codex.close=()=>{};codex.interrupt=async()=>{};
    codex.turn=async(id,text,delta)=>{const reply='Commençons par clarifier votre objectif, puis examinons les options et leurs compromis. Cette démonstration fonctionne sans réseau.\n\nVous pouvez construire mon identité avec F4 et consulter les souvenirs avec F3.';for(let i=0;i<reply.length;i+=8){await new Promise(r=>setTimeout(r,12));delta(reply.slice(0,i+8));}return {status:'completed',text:reply}};
    store.session('demo-welcome','Comprendre notre projet',root);store.message('demo-welcome','user','Comment peux-tu m’aider à apprendre en travaillant ?');store.message('demo-welcome','assistant','En reliant les explications à votre projet, en explicitant les compromis et en avançant à votre rythme. Mon identité et ma pédagogie sont modifiables avec F4.');store.addMemory('Préférer des explications concrètes avec un exemple.',{scope:'personal',source:'Démonstration'});
  }else codex=new Codex();
  const engine=new Engine(store,codex);
  try{await engine.project(args.project||store.get('lastProject')||root);}catch(e){if(args.project)throw e;await engine.project(root);}
  const audio=new Audio(store);
  ui=createUI({engine,store,audio,demo:!!args.demo,onClose:async()=>{store.close();store=null;release();if(temporary)rmSync(temporary,{recursive:true,force:true});process.exit(0);}});
  if(args.resume)await ui.load(args.resume);
  process.once('SIGTERM',()=>ui.close());process.once('SIGINT',()=>ui.close());
  process.on('uncaughtException',async e=>{await shutdownError(e)});process.on('unhandledRejection',async e=>{await shutdownError(e)});
}catch(e){await shutdownError(e);}
async function shutdownError(error){
  // Restore the terminal before showing an unexpected fatal error.
  ui?.screen.destroy();try{store?.close()}catch{}release();if(temporary)rmSync(temporary,{recursive:true,force:true});console.error('Echo : '+(error?.message||String(error)));process.exit(1);
}
