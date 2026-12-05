import {spawn,spawnSync} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm,rename} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {ElevenLabsClient} from '@elevenlabs/elevenlabs-js';
import { parseVoiceVolume } from './workspace-controls.mjs';
export function available(command){return spawnSync('which',[command],{stdio:'ignore'}).status===0;}
export function audioDoctor(){return {micro:available('ffmpeg'),player:available('ffplay'),key:!!process.env.ELEVENLABS_API_KEY};}
function processDone(child){return new Promise((resolve,reject)=>{child.once('error',reject);child.once('close',(code,signal)=>resolve({code,signal}));});}
export class Audio {
  constructor(store, { onPlayback, onPlaybackState, english = false } = {}) {
    this.store=store;this.recording=null;this.playing=null;this.controller=null;this.generation=0;
    this.english = english;
    this.onPlayback = onPlayback;
    this.onPlaybackState = onPlaybackState;
    this.playbackActive = false;
  }
  setPlaybackActive(active) {
    if (this.playbackActive === active) return;
    this.playbackActive = active;
    this.onPlayback?.(active);
  }
  get voiceEnabled() {
    return this.store.get('voicePlayback') !== 'false';
  }
  get playbackState() {
    return this.paused ? 'paused' : this.playing ? 'playing' : this.controller ? 'loading' : 'idle';
  }

  pausePlayback() {
    if (this.paused || !this.playing?.kill('SIGSTOP')) return;
    this.paused = true;
    this.wasPlaying = this.playbackActive;
    this.setPlaybackActive(false);
    this.onPlaybackState?.();
  }

  resumePlayback() {
    if (!this.paused || !this.playing?.kill('SIGCONT')) return;
    this.paused = false;
    this.setPlaybackActive(this.wasPlaying);
    this.onPlaybackState?.();
  }

  message(english, legacy) { return this.english ? english : legacy; }

  client() {
    if (!process.env.ELEVENLABS_API_KEY) {
      throw Error(this.message('Set ELEVENLABS_API_KEY in the environment or .env.local.', 'Connexion ElevenLabs absente. Configurez .env.local.'));
    }
    return new ElevenLabsClient();
  }

  async startRecording({ onSilence, onLimit, onFailure } = {}) {
    if (this.recording) throw Error(this.message('The microphone is already active.', 'Le micro est déjà actif.'));
    this.client();
    if (!available('ffmpeg')) throw Error(this.message('ffmpeg is required for microphone input.', 'ffmpeg est requis pour le micro.'));
    this.stopPlayback();
    const r = { controller: new AbortController(), error: '' };
    this.recording = r;
    try {
      r.starting = mkdtemp(path.join(tmpdir(), 'echo-voice-'));
      r.directory = await r.starting;
      r.controller.signal.throwIfAborted();
      r.file = path.join(r.directory, 'message.wav');
      r.child = spawn('ffmpeg', [
        '-hide_banner', '-loglevel', onSilence ? 'info' : 'error',
        '-f', 'pulse', '-i', process.env.ECHO_AUDIO_INPUT || 'default',
        ...(onSilence ? ['-af', 'silencedetect=noise=-40dB:d=1.5'] : []),
        '-t', '120', '-ac', '1', '-ar', '16000', '-y', r.file,
      ], { stdio: ['pipe', 'ignore', 'pipe'] });
      r.done = processDone(r.child);
      r.child.stdin.on('error', () => {});
      r.child.stderr.on('data', data => { r.error = (r.error + data.toString()).slice(-4000); });
      let triggered = false;
      const trigger = callback => {
        if (!callback || triggered || this.recording !== r || r.finishing) return;
        triggered = true;
        r.notification = setImmediate(() => {
          if (this.recording === r && !r.finishing) callback();
        });
      };
      if (onSilence) {
        createInterface({ input: r.child.stderr }).on('line', line => {
          const match = line.match(/silence_start:\s*([\d.]+)/);
          if (match && Number(match[1]) > 0.4) trigger(onSilence);
        });
      }
      r.timer = setTimeout(() => trigger(onLimit), 119000);
      const exited = r.done.then(({ code }) => {
        if (code !== 0) throw this.recordingError(r);
        trigger(onLimit);
      }, () => { throw this.recordingError(r); });
      exited.catch(error => {
        if (r.ready) trigger(() => onFailure?.(error));
      });
      await Promise.race([exited, new Promise(resolve => { r.opening = setTimeout(resolve, 150); })]);
      r.controller.signal.throwIfAborted();
      r.ready = true;
    } catch (error) {
      await this.releaseRecording(r);
      throw error;
    } finally {
      clearTimeout(r.opening);
    }
  }

  recordingError(r) {
    const hint = this.message(
      'Microphone capture failed. Check PulseAudio/PipeWire access, microphone permissions and ECHO_AUDIO_INPUT.',
      'Impossible de lancer le micro.',
    );
    return Error(hint + (r.error.trim() ? '\n' + r.error.trim() : ''));
  }

  async finishRecording({ languageCode = 'fr' } = {}) {
    const r = this.recording;
    if (!r || r.finishing) throw Error(this.message('There is no active recording.', 'Aucun enregistrement en cours.'));
    clearTimeout(r.timer);
    r.finishing = this.transcribe(r, languageCode);
    try {
      return await r.finishing;
    } finally {
      await this.releaseRecording(r);
    }
  }

  async transcribe(r, languageCode) {
    if (r.child.exitCode === null && r.child.stdin.writable) r.child.stdin.end('q\n');
    const timer = setTimeout(() => r.child.kill('SIGKILL'), 4000);
    let result;
    try {
      result = await r.done;
    } finally {
      clearTimeout(timer);
    }
    r.controller.signal.throwIfAborted();
    if (result.code !== 0) throw this.recordingError(r);
    const bytes = await readFile(r.file, { signal: r.controller.signal });
    if (bytes.length < 3300) throw Error(this.message('Recording is too short.', 'Message vocal trop court.'));
    r.controller.signal.throwIfAborted();
    return this.transcribeFile(new File([bytes], 'message.wav', { type: 'audio/wav' }), languageCode, r.controller.signal);
  }

  async transcribeFile(file, languageCode, signal) {
    const data = await this.client().speechToText.convert({
      file,
      modelId: this.store.get('transcriptionModel'),
      ...(languageCode == null ? {} : { languageCode }),
      tagAudioEvents: false,
    }, { abortSignal: signal, timeoutInSeconds: 90, maxRetries: 0 });
    if (!data.text?.trim()) throw Error(this.message('No speech was recognized.', 'Aucune parole reconnue.'));
    return data.text.trim();
  }

  releaseRecording(r) {
    r.cleanup ??= (async () => {
      clearTimeout(r.timer);
      clearImmediate(r.notification);
      const directory = await r.starting.catch(() => undefined);
      if (directory) await rm(directory, { recursive: true, force: true });
    })().finally(() => {
      if (this.recording === r) this.recording = null;
    });
    return r.cleanup;
  }

  requirePlayback() {
    if (!available('ffplay')) {
      throw Error(this.message('ffplay is required for voice playback.', 'ffplay est requis pour lire la voix.'));
    }
  }

  async remainingQuota(signal) {
    if (!process.env.ELEVENLABS_API_KEY || signal.aborted) return null;
    const { characterCount, characterLimit } = await this.client().user.subscription.get({
      abortSignal: signal, timeoutInSeconds: 4, maxRetries: 0,
    });
    if (!Number.isFinite(characterCount) || characterCount < 0 ||
        !Number.isFinite(characterLimit) || characterLimit <= 0) return null;
    return 100 * Math.max(0, (characterLimit - characterCount) / characterLimit);
  }

  voice() {
    return {
      id: process.env.ELEVENLABS_VOICE_ID || this.store.get('voiceId'),
      model: this.store.get('voiceModel'),
    };
  }

  welcomePath(voice) {
    const hash = createHash('sha256').update(JSON.stringify(voice)).digest('hex').slice(0, 24);
    return path.join(this.store.directory, `welcome-${hash}.mp3`);
  }

  async synthesize(text, languageCode, signal, voice = this.voice()) {
    const audio = await this.client().textToSpeech.convert(voice.id, {
      text, modelId: voice.model, languageCode: languageCode ?? undefined, outputFormat: 'mp3_44100_128',
    }, { abortSignal: signal, timeoutInSeconds: 90, maxRetries: 0 });
    return Buffer.from(await new Response(audio).arrayBuffer());
  }

  async generateWelcome(voice, signal) {
    const bytes = await this.synthesize('Echo is ready. Press F two to dictate, or F three to start a call.',
      'en', signal, voice);
    signal.throwIfAborted();
    if (!bytes.length) throw Error('ElevenLabs returned no greeting audio.');
    const directory = await mkdtemp(path.join(this.store.directory, '.welcome-'));
    try {
      const file = path.join(directory, 'welcome.mp3');
      await writeFile(file, bytes, { mode: 0o600 });
      signal.throwIfAborted();
      await rename(file, this.welcomePath(voice));
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  async speak(text,{languageCode='fr'}={}){
    if (!this.voiceEnabled || !text.trim()) return;
    if(text.length>10000)throw Error(this.message('Voice playback supports replies up to 10,000 characters.', 'Réponse trop longue pour une lecture unique (10000 caractères maximum).'));
    this.requirePlayback();
    this.stopPlayback();const generation=this.generation;const controller=new AbortController();this.controller=controller;
    this.onPlaybackState?.();
    let directory;
    try{
      const bytes = await this.synthesize(text, languageCode, controller.signal);
      if(generation!==this.generation)return;
      directory=await mkdtemp(path.join(tmpdir(),'echo-speech-'));const file=path.join(directory,'reply.mp3');await writeFile(file,bytes,{mode:0o600});
      if(generation!==this.generation)return;
      await this.playFile(file, generation);
    }catch(e){if(generation===this.generation)throw e;}finally{if(generation===this.generation){this.controller=null;this.playing=null;this.paused=false;this.setPlaybackActive(false);this.onPlaybackState?.();}if(directory)await rm(directory,{recursive:true,force:true});}
  }
  playbackVolume() {
    return parseVoiceVolume(this.store.get('voiceVolume')) ?? 100;
  }

  async playFile(file, generation) {
    const indicator = Boolean(this.onPlayback);
    const volume = this.playbackVolume();
    const filters = volume > 100
      ? [`volume=${Math.min(volume, 200) / 100}`, 'alimiter=limit=0.95:level=false:latency=true']
      : [];
    if (volume > 200) {
      // Keep the 200% signal as the baseline and round off only the new peaks.
      const sample = `val(ch)*${volume / 200}`;
      filters.push(`aeval=exprs='if(lte(abs(${sample}),0.95),${sample},sgn(${sample})*(0.95+0.049*tanh((abs(${sample})-0.95)/0.049)))':c=same`);
    }
    const gain = filters.length ? ['-af', filters.join(',')] : [];
    const child = spawn('ffplay', [
      '-nodisp', '-autoexit', '-volume', String(Math.min(volume, 100)), ...gain,
      '-loglevel', 'error', ...(indicator ? ['-stats'] : []), file,
    ], {
      stdio: indicator ? ['ignore', 'ignore', 'pipe'] : 'ignore',
    });
    this.playing = child;
    this.onPlaybackState?.();
    if (indicator) {
      // ffplay reports an audio clock after playback starts. Startup frames have no clock.
      createInterface({ input: child.stderr }).on('line', line => {
        if (generation === this.generation && !this.paused && /^\s*\d+\.\d+\s+M-A:/.test(line)) this.setPlaybackActive(true);
      });
    }
    const result=await processDone(child);if(generation===this.generation&&result.code!==0)throw Error(this.message('Voice playback failed. Check the audio output.', 'Lecture audio impossible. Vérifiez la sortie son.'));
  }

  async welcome(file) {
    if (!this.voiceEnabled || !available('ffplay')) return;
    this.stopPlayback();
    const generation = this.generation;
    this.controller = new AbortController();
    this.onPlaybackState?.();
    try {
      await this.playFile(file, generation);
    } finally {
      if (generation === this.generation) {
        this.controller = null;
        this.playing = null;
        this.paused = false;
        this.setPlaybackActive(false);
        this.onPlaybackState?.();
      }
    }
  }

  stopPlayback() {
    this.generation++;
    this.controller?.abort();
    this.controller = null;
    this.playing?.kill('SIGKILL');
    this.playing = null;
    this.paused = false;
    this.setPlaybackActive(false);
    this.onPlaybackState?.();
  }
  async cancelRecording() {
    const r = this.recording;
    if (!r) return;
    r.controller.abort();
    r.child?.kill('SIGKILL');
    await r.done?.catch(() => {});
    await r.finishing?.catch(() => {});
    await this.releaseRecording(r);
  }
  async close(){this.stopPlayback();await this.cancelRecording();}
}
