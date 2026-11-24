import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { Codex } from './codex.mjs';

const quotaInterval = 5 * 60_000;

function quotaWindows(result) {
  const codex = result?.rateLimitsByLimitId?.codex;
  const fallback = result?.rateLimits;
  const limits = codex ?? (fallback?.limitId == null || fallback.limitId === 'codex' ? fallback : null);
  return ['primary', 'secondary'].flatMap(window => {
    const { usedPercent, windowDurationMins } = limits?.[window] ?? {};
    if (!Number.isFinite(usedPercent) || usedPercent < 0 || usedPercent > 100
      || !Number.isSafeInteger(windowDurationMins) || windowDurationMins <= 0) return [];
    return [{ window, minutes: windowDurationMins, remaining: 100 - usedPercent }];
  }).sort((a, b) => a.remaining - b.remaining);
}

export async function readCodexQuota({ command, env, timeout = 4000, signal } = {}) {
  if (signal?.aborted) return [];
  const codex = new Codex({ command, env, timeout });
  const connecting = codex.connect();
  const exited = codex.child && once(codex.child, 'exit').catch(() => {});
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    codex.close('SIGKILL');
    codex.child?.stdout.destroy();
    codex.child?.stderr.destroy();
  };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    await connecting;
    if (stopped) return [];
    return quotaWindows(await codex.rpc('account/rateLimits/read'));
  } catch {
    return [];
  } finally {
    signal?.removeEventListener('abort', stop);
    stop();
    await exited;
  }
}

function duration(minutes) {
  if (minutes % 1440 === 0) return `${minutes / 1440}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
}

function remainingLabel({ remaining, minutes }) {
  return `${duration(minutes)} ${remainingPercent(remaining)}`;
}

function remainingPercent(remaining) {
  const percent = remaining > 0 && remaining < 1 ? '<1' : Math.floor(remaining);
  return `${percent}% left`;
}

function tmuxStatus() {
  const socket = process.env.ECHO_TMUX_SOCKET;
  const pane = process.env.TMUX_PANE;
  if (!socket || !process.env.TMUX || !/^%\d+$/.test(pane)) return;
  const run = (...args) => spawnSync('tmux', ['-L', socket, ...args], { encoding: 'utf8', timeout: 150 });
  return (option, value) => {
    if (value) run('set-option', '-t', 'echo', option, value);
  };
}

export function createPresence({ status = tmuxStatus(), read = readCodexQuota, autoQuota = true, voiceEnabled = () => false, readVoice, readRouter } = {}) {
  const controller = new AbortController();
  const latest = new Map();
  function publish(option, label) {
    latest.set(option, label);
    status?.(option, label);
  }
  let check;
  let voiceCheck;
  function refresh() {
    if (controller.signal.aborted) return Promise.resolve([]);
    if (!check) {
      check = Promise.resolve().then(() => read({ signal: controller.signal })).catch(() => [])
        .then(windows => {
          if (!controller.signal.aborted) {
            publish('@echo_quota', windows.length ? `Codex ${remainingLabel(windows[0])}` : 'Codex quota unavailable');
          }
          return windows;
        }).finally(() => { check = undefined; });
    }
    return check;
  }
  function refreshVoice() {
    if (controller.signal.aborted || !voiceEnabled()) return Promise.resolve('');
    if (!voiceCheck) {
      voiceCheck = Promise.resolve().then(() => readVoice(controller.signal)).catch(() => null)
        .then(remaining => {
          const label = Number.isFinite(remaining) ? `ElevenLabs ${remainingPercent(remaining)}` : 'ElevenLabs quota unavailable';
          if (!controller.signal.aborted) publish('@echo_elevenlabs', label);
          return label;
        }).finally(() => { voiceCheck = undefined; });
    }
    return voiceCheck;
  }
  let routerCheck;
  function refreshRouter() {
    if (!readRouter || controller.signal.aborted) return Promise.resolve('');
    if (!routerCheck) {
      routerCheck = Promise.resolve().then(() => readRouter(controller.signal))
        .catch(() => 'OpenRouter quota unavailable')
        .then(label => {
          if (!controller.signal.aborted) publish('@echo_openrouter', label);
          return label;
        }).finally(() => { routerCheck = undefined; });
    }
    return routerCheck;
  }
  let timer;
  if (status && (autoQuota || readVoice || readRouter)) {
    if (autoQuota) {
      publish('@echo_quota', 'Codex quota …');
      void refresh();
    }
    void refreshVoice();
    void refreshRouter();
    timer = setInterval(() => {
      if (autoQuota) void refresh();
      void refreshVoice();
      void refreshRouter();
    }, quotaInterval).unref();
  }
  return {
    refreshVoice,
    snapshot: () => [...latest.values()],
    async quota() {
      const [windows, voice, router] = await Promise.all([refresh(), refreshVoice(), refreshRouter()]);
      const codex = windows.length
        ? windows.map(window => `Codex ${window.window} · ${remainingLabel(window)}`).join('\n')
        : 'Codex quota unavailable.';
      return [codex, router, voice].filter(Boolean).join('\n');
    },
    async close() {
      if (controller.signal.aborted) return Promise.all([check, voiceCheck, routerCheck]);
      controller.abort();
      clearInterval(timer);
      status?.('@echo_quota', '');
      await Promise.all([check, voiceCheck, routerCheck]);
    },
  };
}
