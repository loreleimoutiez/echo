export function createWorkspaceVoice({ audio, status, insert, submit, autoVoice, report, onCancel }) {
  let session;

  async function run(current) {
    const { call, controller: { signal } } = current;
    try {
      if (call) audio.requirePlayback();
      do {
        signal.throwIfAborted();
        let endTurn;
        let failTurn;
        const recording = new Promise((resolve, reject) => {
          endTurn = resolve;
          failTurn = reject;
        });
        // Capture can fail while the microphone is still opening.
        recording.catch(() => {});
        const abort = () => endTurn();
        current.endTurn = endTurn;
        signal.addEventListener('abort', abort, { once: true });
        try {
          status(call ? 'Call · Opening microphone…' : 'Mic · Opening…');
          await audio.startRecording({
            onSilence: call ? endTurn : undefined,
            onLimit: endTurn,
            onFailure: failTurn,
          });
          signal.throwIfAborted();
          status(call ? 'Call · Listening (F2 ends turn)' : 'Mic · Recording (F2 review · F4 send)');
          await recording;
        } finally {
          signal.removeEventListener('abort', abort);
          current.endTurn = undefined;
        }
        signal.throwIfAborted();
        status(call ? 'Call · Transcribing…' : 'Mic · Transcribing…');
        const transcript = await audio.finishRecording({ languageCode: null });
        signal.throwIfAborted();
        if (!call && !current.send) {
          insert(transcript);
          return;
        }
        status(call ? 'Call · Waiting for reply…' : 'Dictation · Waiting for reply…');
        const reply = await submit(transcript, signal);
        signal.throwIfAborted();
        if (call || autoVoice()) {
          status(call ? 'Call · Preparing or playing reply…' : 'Preparing or playing reply…');
          await audio.speak(typeof reply === 'string' ? reply : reply.reply, { languageCode: null });
        }
        if (reply?.endCall) return reply.afterCall;
      } while (call);
    } catch (error) {
      if (!signal.aborted) report(error.message);
    } finally {
      await (current.cleanup ?? audio.cancelRecording());
    }
  }

  function start(call, send = false) {
    const current = { call, send, controller: new AbortController() };
    session = current;
    current.done = run(current).then(afterCall => {
      session = undefined;
      status('');
      return afterCall?.();
    }).catch(error => {
      session = undefined;
      status('');
      report(error.message);
    });
  }

  function cancel() {
    onCancel?.();
    if (!session) return false;
    if (!session.controller.signal.aborted) {
      session.controller.abort();
      status(session.call ? 'Call · Stopping…' : 'Mic · Cancelling…');
      audio.stopPlayback();
      session.cleanup = audio.cancelRecording().catch(error => report(error.message));
    }
    return true;
  }

  return {
    stopCall() {
      if (session?.call) cancel();
    },
    get active() { return Boolean(session); },
    mic(busy, send = false) {
      if (session?.endTurn) {
        session.send = send;
        session.endTurn();
      } else if (!session && !busy) start(false, send);
    },
    call(busy) {
      if (session?.call) cancel();
      else if (!session && !busy) {
        if (audio.voiceEnabled === false) report('Enable voice playback in Settings → Voice to start a call.');
        else start(true);
      }
    },
    cancel,
    async close() {
      const current = session;
      cancel();
      await current?.done;
    },
  };
}
