import {spawn,spawnSync} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import { createInterface } from 'node:readline';
import path from 'node:path';
import {ElevenLabsClient} from '@elevenlabs/elevenlabs-js';
export function available(command){return spawnSync('which',[command],{stdio:'ignore'}).status===0;}
export function audioDoctor(){return {micro:available('ffmpeg'),player:available('ffplay'),key:!!process.env.ELEVENLABS_API_KEY};}
function processDone(child){return new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));});}
export class Audio {
  constructor(store, { onPlayback } = {}) {
    this.store=store;this.recording=null;this.playing=null;this.controller=null;this.generation=0;this.transcription=null;
    this.onPlayback = onPlayback;
    this.playbackActive = false;
  }
  setPlaybackActive(active) {
    if (this.playbackActive === active) return;
    this.playbackActive = active;
    this.onPlayback?.(active);
  }
  client(){if(!process.env.ELEVENLABS_API_KEY)throw Error('Connexion ElevenLabs absente. Configurez .env.local.');return new ElevenLabsClient();}
  async startRecording({onSilence,onLimit,onFailure}={}){
    if(this.recording)throw Error('Le micro est déjà actif.');
    this.client();
    if(!available('ffmpeg'))throw Error('ffmpeg est requis pour le micro.');
    this.stopPlayback();const directory=await mkdtemp(path.join(tmpdir(),'echo-voice-'));const file=path.join(directory,'message.wav');
    const child=spawn('ffmpeg',['-hide_banner','-loglevel',onSilence?'info':'error','-f','pulse','-i',process.env.ECHO_AUDIO_INPUT||'default',...(onSilence?['-af','silencedetect=noise=-40dB:d=1.5']:[]),'-t','120','-ac','1','-ar','16000','-y',file],{stdio:['pipe','ignore','pipe']});
    let error='',triggered=false;
    const r={child,directory,file,error:()=>error,done:processDone(child),timer:null};this.recording=r;
    const trigger=callback=>{if(triggered||this.recording!==r)return;triggered=true;setImmediate(()=>{if(this.recording===r)callback?.();});};
    child.stderr.on('data',data=>{error=(error+data.toString()).slice(-4000);const matches=[...data.toString().matchAll(/silence_start:\s*([\d.]+)/g)];if(matches.some(m=>Number(m[1])>.4))trigger(onSilence);});
    r.timer=setTimeout(()=>trigger(onLimit),119000);
    r.done.then(result=>{if(this.recording===r&&result.code!==0)trigger(()=>onFailure?.(Error(error||'Le micro ne répond pas.')));}).catch(e=>trigger(()=>onFailure?.(e)));
    child.stdin.on('error',()=>{});
    await new Promise(resolve=>setTimeout(resolve,150));
    if(child.exitCode!==null){this.recording=null;clearTimeout(r.timer);await rm(directory,{recursive:true,force:true});throw Error(error||'Impossible de lancer le micro.');}
  }
  async finishRecording(){
    const r=this.recording;if(!r)throw Error('Aucun enregistrement en cours.');this.recording=null;clearTimeout(r.timer);
    try{
      if(r.child.exitCode===null&&r.child.stdin.writable)r.child.stdin.end('q\n');
      const timer=setTimeout(()=>r.child.kill('SIGKILL'),4000);
      let result;try{result=await r.done}finally{clearTimeout(timer)}
      if(result.code!==0)throw Error('Enregistrement interrompu : '+r.error());
      const bytes=await readFile(r.file);if(bytes.length<3300)throw Error('Message vocal trop court.');
      this.transcription=new AbortController();
      const data=await this.client().speechToText.convert({file:new File([bytes],'message.wav',{type:'audio/wav'}),modelId:this.store.get('transcriptionModel'),languageCode:'fr',tagAudioEvents:false},{abortSignal:this.transcription.signal,timeoutInSeconds:90,maxRetries:0});
      if(!data.text?.trim())throw Error('Aucune parole reconnue.');return data.text.trim();
    }finally{this.transcription=null;await rm(r.directory,{recursive:true,force:true});}
  }
  async speak(text,{languageCode='fr'}={}){
    if(!text.trim())return;
    if(text.length>10000)throw Error('Réponse trop longue pour une lecture unique (10000 caractères maximum).');
    if(!available('ffplay'))throw Error('ffplay est requis pour lire la voix.');
    this.stopPlayback();const generation=this.generation;const controller=new AbortController();this.controller=controller;
    let directory;
    try{
      const audio=await this.client().textToSpeech.convert(process.env.ELEVENLABS_VOICE_ID||this.store.get('voiceId'),{text,modelId:this.store.get('voiceModel'),languageCode:languageCode??undefined,outputFormat:'mp3_44100_128'},{abortSignal:controller.signal,timeoutInSeconds:90,maxRetries:0});
      const bytes=Buffer.from(await new Response(audio).arrayBuffer());
      if(generation!==this.generation)return;
      directory=await mkdtemp(path.join(tmpdir(),'echo-speech-'));const file=path.join(directory,'reply.mp3');await writeFile(file,bytes,{mode:0o600});
      if(generation!==this.generation)return;
      const indicator = Boolean(this.onPlayback);
      const child = spawn('ffplay', ['-nodisp', '-autoexit', '-loglevel', 'error', ...(indicator ? ['-stats'] : []), file], {
        stdio: indicator ? ['ignore', 'ignore', 'pipe'] : 'ignore',
      });
      this.playing = child;
      if (indicator) {
        // ffplay reports an audio clock after playback starts. Startup frames have no clock.
        createInterface({ input: child.stderr }).on('line', line => {
          if (generation === this.generation && /^\s*\d+\.\d+\s+M-A:/.test(line)) this.setPlaybackActive(true);
        });
      }
      const result=await processDone(child);if(generation===this.generation&&result.code!==0)throw Error('Lecture audio impossible. Vérifiez la sortie son.');
    }catch(e){if(generation===this.generation)throw e;}finally{if(generation===this.generation){this.controller=null;this.playing=null;this.setPlaybackActive(false);}if(directory)await rm(directory,{recursive:true,force:true});}
  }
  stopPlayback(){this.generation++;this.controller?.abort();this.controller=null;this.playing?.kill();this.playing=null;this.setPlaybackActive(false);}
  async cancelRecording(){this.transcription?.abort();const r=this.recording;this.recording=null;if(r){clearTimeout(r.timer);r.child.kill('SIGKILL');await r.done.catch(()=>{});await rm(r.directory,{recursive:true,force:true});}}
  async close(){this.stopPlayback();await this.cancelRecording();}
}
