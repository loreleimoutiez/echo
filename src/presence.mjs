import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { Codex } from './codex.mjs';

const quotaInterval = 5 * 60_000;
const waveFrames = ['▂▁▁▁▁', '▃▂▁▁▁', '▂▃▂▁▁', '▁▂▃▂▁', '▁▁▂▃▂', '▁▁▁▂▃'];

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
  const percent = remaining > 0 && remaining < 1 ? '<1' : Math.floor(remaining);
  return `${duration(minutes)} ${percent}% left`;
}

function tmuxStatus() {
  const socket = process.env.ECHO_TMUX_SOCKET;
  const pane = process.env.TMUX_PANE;
  if (!socket || !process.env.TMUX || !/^%\d+$/.test(pane)) return;
  const run = (...args) => spawnSync('tmux', ['-L', socket, ...args], { encoding: 'utf8', timeout: 150 });
  const window = run('display-message', '-p', '-t', pane, '#{window_id}').stdout?.trim();
  if (!/^@\d+$/.test(window)) return;
  return (option, value) => {
    const args = value ? ['-w', '-t', window, option, value] : ['-wu', '-t', window, option];
    run('set-option', ...args, ';', 'refresh-client', '-S');
  };
}

export function createPresence({ status = tmuxStatus(), read = readCodexQuota, frameInterval = 160, autoQuota = true } = {}) {
  const controller = new AbortController();
  let check;
  let wave;
  function refresh() {
    if (controller.signal.aborted) return Promise.resolve([]);
    if (!check) {
      check = Promise.resolve().then(() => read({ signal: controller.signal })).catch(() => [])
        .then(windows => {
          if (!controller.signal.aborted) {
            status?.('@echo_quota', windows.length ? `Codex ${remainingLabel(windows[0])}` : 'Codex quota unavailable');
          }
          return windows;
        }).finally(() => { check = undefined; });
    }
    return check;
  }
  let timer;
  if (status && autoQuota) {
    status('@echo_quota', 'Codex quota …');
    void refresh();
    timer = setInterval(refresh, quotaInterval).unref();
  }
  function playback(active) {
    if (!status) return;
    if (!active) {
      if (wave) {
        clearInterval(wave);
        wave = undefined;
        status('@echo_wave', '');
      }
    } else if (!wave && !controller.signal.aborted) {
      let index = 0;
      const draw = () => status('@echo_wave', waveFrames[index++ % waveFrames.length]);
      draw();
      wave = setInterval(draw, frameInterval).unref();
    }
  }
  return {
    playback: status ? playback : undefined,
    async quota() {
      const windows = await refresh();
      return windows.length
        ? windows.map(window => `Codex ${window.window} · ${remainingLabel(window)}`).join('\n')
        : 'Codex quota unavailable.';
    },
    async close() {
      if (controller.signal.aborted) return check;
      controller.abort();
      clearInterval(timer);
      playback(false);
      status?.('@echo_quota', '');
      await check;
    },
  };
}
