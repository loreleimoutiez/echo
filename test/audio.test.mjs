import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,rmSync,readFileSync,statSync} from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {Audio} from '../src/audio.mjs';

test('voice messages, silence detection, synthesis and cancellation use mocked audio devices and SDK',async()=>{
 const directory=mkdtempSync(path.join(tmpdir(),'echo-audio-test-'));const originalPath=process.env.PATH,originalVoice=process.env.ELEVENLABS_VOICE_ID;
 let audio;
 try{
 writeFileSync(path.join(directory,'ffmpeg'),`#!/usr/bin/env node
require('node:fs').writeFileSync(process.argv.at(-1),Buffer.alloc(5000));
setTimeout(()=>process.stderr.write('silence_start: 2.0\\n'),250);
process.stdin.on('data',()=>process.exit(0));
`,{mode:0o755});
 writeFileSync(path.join(directory,'ffplay'),'#!/usr/bin/env node\nsetTimeout(()=>process.exit(0),100);\n',{mode:0o755});
 process.env.PATH=directory+':'+originalPath;delete process.env.ELEVENLABS_VOICE_ID;
 const settings={voiceId:'glod-id',voiceModel:'eleven_flash_v2_5',transcriptionModel:'scribe_v3'};
 audio=new Audio({directory,get:key=>settings[key]});const calls=[];
 audio.client=()=>({
   speechToText:{convert:async input=>{calls.push(input);return {text:'Comprendre ce projet'}}},
   textToSpeech:{convert:async(id,input)=>{
     calls.push({id,...input});
     return new ReadableStream({start(controller){controller.enqueue(new Uint8Array([1,2,3]));controller.close();}});
   }}
 });
 let resolveSilence;const silence=new Promise(resolve=>{resolveSilence=resolve});
 await audio.startRecording({onSilence:resolveSilence});
 await Promise.race([silence,new Promise((_,reject)=>setTimeout(()=>reject(Error('Silence not detected')),1500).unref())]);
 assert.equal(await audio.finishRecording(),'Comprendre ce projet');assert.equal(calls[0].modelId,'scribe_v3');assert.ok(calls[0].file instanceof File);
 await audio.speak('Bonjour');assert.equal(calls[1].id,'glod-id');assert.equal(calls[1].languageCode,'fr');
 const oldKey = process.env.ELEVENLABS_API_KEY;
 process.env.ELEVENLABS_API_KEY = 'mock-key';
 const client = audio.client;
 try {
   audio.client = () => ({ user: { subscription: { get: async () => ({
     characterCount: 250, characterLimit: 1000,
   }) } } });
   assert.equal(await audio.remainingQuota(new AbortController().signal), 75);
 } finally {
   audio.client = client;
   if (oldKey === undefined) delete process.env.ELEVENLABS_API_KEY;
   else process.env.ELEVENLABS_API_KEY = oldKey;
 }
 const signal = new AbortController().signal;
 const firstVoice = audio.voice();
 await audio.generateWelcome(firstVoice, signal);
 const firstGreeting = audio.welcomePath(firstVoice);
 assert.deepEqual([...readFileSync(firstGreeting)], [1, 2, 3]);
 assert.equal(statSync(firstGreeting).mode & 0o777, 0o600);
 assert.equal(calls[2].languageCode, 'en');
 settings.voiceId = 'updated-voice';
 const nextVoice = audio.voice();
 await audio.generateWelcome(nextVoice, signal);
 assert.notEqual(audio.welcomePath(nextVoice), firstGreeting);
 assert.equal(calls[3].id, 'updated-voice');
 await audio.welcome(audio.welcomePath(nextVoice));
 assert.equal(calls.length, 4); // Playing the saved greeting makes no synthesis request.
 audio.client=()=>({textToSpeech:{convert:(_id,_input,options)=>new Promise((_,reject)=>options.abortSignal.addEventListener('abort',()=>reject(Error('Aborted')),{once:true}))}});
 const speaking=audio.speak('Interrompre');setTimeout(()=>audio.stopPlayback(),20);await speaking;
 assert.equal(audio.playing,null);
 await audio.startRecording();await audio.cancelRecording();assert.equal(audio.recording,null);
 }finally{await audio?.close();process.env.PATH=originalPath;if(originalVoice===undefined)delete process.env.ELEVENLABS_VOICE_ID;else process.env.ELEVENLABS_VOICE_ID=originalVoice;rmSync(directory,{recursive:true,force:true})}
});

test('disabling voice playback skips speech synthesis and the startup greeting', async () => {
  const settings = {};
  const audio = new Audio({ get: key => settings[key] });
  assert.equal(audio.voiceEnabled, true);

  settings.voicePlayback = 'false';
  audio.requirePlayback = () => assert.fail('Muted speech must skip playback setup');
  audio.playFile = () => assert.fail('Muted greetings must skip playback');
  await audio.speak('Hello');
  await audio.welcome('unused.mp3');
  assert.equal(audio.generation, 0);

  settings.voicePlayback = 'true';
  assert.equal(audio.voiceEnabled, true);
});
