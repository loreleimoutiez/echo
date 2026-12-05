import { readFileSync, readdirSync, statfsSync } from 'node:fs';
import { freemem, totalmem } from 'node:os';
import path from 'node:path';

const gib = 1024 ** 3;

function read(file) {
  try {
    return readFileSync(file, 'utf8').trim();
  } catch {
    return '';
  }
}

function files(directory) {
  try {
    return readdirSync(directory);
  } catch {
    return [];
  }
}

function temperature(file) {
  const raw = read(file);
  if (!/^-?\d+$/.test(raw)) return;
  const value = Number(raw) / 1000;
  if (value >= -30 && value <= 150) return Math.round(value);
}

function temperatures(sys) {
  const readings = { cpu: [], gpu: [] };
  const firmwareGpu = [];
  const hwmon = path.join(sys, 'class/hwmon');
  for (const entry of files(hwmon)) {
    const directory = path.join(hwmon, entry);
    const name = read(path.join(directory, 'name'));
    const group = /^(coretemp|k10temp|zenpower|cpu_thermal)$/.test(name) ? 'cpu'
      : /^(amdgpu|nouveau|i915|xe|nvidia)$/.test(name) ? 'gpu' : undefined;
    const dell = /^(dell_ddv|dell_smm)$/.test(name);
    if (!group && !dell) continue;
    for (const file of files(directory)) {
      if (!/^temp\d+_input$/.test(file)) continue;
      const value = temperature(path.join(directory, file));
      if (value === undefined) continue;
      if (group) {
        readings[group].push(value);
      } else if (/^(?:video|gpu)$/i.test(read(path.join(directory, file.replace('_input', '_label'))))) {
        firmwareGpu.push(value);
      }
    }
  }
  const thermal = path.join(sys, 'class/thermal');
  for (const entry of files(thermal)) {
    if (!/^thermal_zone\d+$/.test(entry)) continue;
    const directory = path.join(thermal, entry);
    const name = read(path.join(directory, 'type'));
    const group = /^(x86_pkg_temp|cpu[-_]?thermal|soc_thermal)$/.test(name) ? 'cpu'
      : /^gpu[-_]?thermal$/.test(name) ? 'gpu' : undefined;
    if (!group) continue;
    const value = temperature(path.join(directory, 'temp'));
    if (value !== undefined) readings[group].push(value);
  }
  if (!readings.gpu.length) readings.gpu = firmwareGpu;
  return Object.fromEntries(Object.entries(readings)
    .filter(([, values]) => values.length)
    .map(([name, values]) => [name, Math.max(...values)]));
}

export function systemInfo(directory, { proc = '/proc', sys = '/sys' } = {}) {
  let disk;
  try {
    const stat = statfsSync(directory, { bigint: true });
    disk = { available: Number(stat.bavail * stat.bsize), total: Number(stat.blocks * stat.bsize) };
  } catch {
    // The selected directory may have been moved or unmounted.
  }
  const meminfo = read(path.join(proc, 'meminfo'));
  const available = meminfo.match(/^MemAvailable:\s+(\d+) kB$/m);
  const total = meminfo.match(/^MemTotal:\s+(\d+) kB$/m);
  const ram = { available: available ? Number(available[1]) * 1024 : freemem(),
    total: total ? Number(total[1]) * 1024 : totalmem() };
  return { disk, ram, ...temperatures(sys) };
}

const capacity = bytes => `${(bytes / gib).toFixed(bytes / gib >= 10 ? 0 : 1)} GiB`;

function usedPercent(metric) {
  if (!metric || !Number.isFinite(metric.total) || metric.total <= 0 || !Number.isFinite(metric.available)) return;
  return Math.round(Math.max(0, Math.min(1, 1 - metric.available / metric.total)) * 100);
}

export function systemSummary(info, compact = false) {
  if (compact) {
    return [
      info.disk ? `Disk ${capacity(info.disk.available).replace(' GiB', 'G')}` : 'Disk —',
      `RAM ${usedPercent(info.ram) ?? '—'}%`,
      info.cpu === undefined ? 'CPU —' : `CPU ${info.cpu}°`,
      info.gpu === undefined ? 'GPU —' : `GPU ${info.gpu}°`,
    ].join(' · ');
  }
  return [
    info.disk && `Disk ${capacity(info.disk.available)} free`,
    `RAM ${capacity(info.ram.available)} available`,
    info.cpu !== undefined && `CPU ${info.cpu}°C`,
    info.gpu !== undefined && `GPU ${info.gpu}°C`,
  ].filter(Boolean).join('  ·  ');
}

export function systemDetails(info) {
  return [
    info.disk ? `Project filesystem: ${capacity(info.disk.available)} free of ${capacity(info.disk.total)}`
      : 'Project filesystem: unavailable',
    `Memory: ${capacity(info.ram.available)} available of ${capacity(info.ram.total)}`,
    `CPU temperature: ${info.cpu === undefined ? 'unavailable' : `${info.cpu}°C`}`,
    `GPU temperature: ${info.gpu === undefined ? 'unavailable' : `${info.gpu}°C`}`,
  ].join('\n');
}

export function usageBar(metric, width = 24) {
  if (!metric || !Number.isFinite(metric.total) || metric.total <= 0 || !Number.isFinite(metric.available)) return '';
  const used = Math.max(0, Math.min(1, 1 - metric.available / metric.total));
  const cells = Math.round(used * width);
  return `${'█'.repeat(cells)}${'░'.repeat(width - cells)}  ${Math.round(used * 100)}% used`;
}

const temperatureThresholds = {
  CPU: [65, 80, 90],
  GPU: [60, 75, 85],
};
const temperatureColors = ['#005f5f', '#ffd700', '#ff8700', '#ff5f5f'];

export function temperatureBackground(component, celsius, palette = temperatureColors) {
  const thresholds = temperatureThresholds[component];
  if (!thresholds || !Number.isFinite(celsius)) return;
  return palette[thresholds.filter(threshold => celsius >= threshold).length];
}

export function systemDashboard(info, columns) {
  const lines = systemDetails(info).split('\n');
  const width = Math.max(1, Math.min(28, columns - 13));
  return [
    lines[0], usageBar(info.disk, width),
    '',
    lines[1], usageBar(info.ram, width),
    '',
    ...lines.slice(2),
  ].join('\n');
}
