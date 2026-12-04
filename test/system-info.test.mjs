import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { contrastRatio, contrastText, indexedColor } from '../src/theme.mjs';
import { systemDashboard, systemDetails, systemInfo, systemSummary, temperatureBackground, usageBar } from '../src/system-info.mjs';

test('system information uses available RAM, the current filesystem, and recognized sensors', t => {
  const root = mkdtempSync(path.join(tmpdir(), 'echo-system-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  function write(file, content) {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  write('meminfo', 'MemTotal: 8388608 kB\nMemAvailable: 3145728 kB\n');
  write('class/hwmon/hwmon0/name', 'coretemp\n');
  write('class/hwmon/hwmon0/temp1_input', '42700\n');
  write('class/hwmon/hwmon0/temp2_input', '49500\n');
  write('class/hwmon/hwmon1/name', 'amdgpu\n');
  write('class/hwmon/hwmon1/temp1_input', '61000\n');
  write('class/hwmon/hwmon2/name', 'dell_ddv\n');
  write('class/hwmon/hwmon2/temp1_label', 'Video\n');
  write('class/hwmon/hwmon2/temp1_input', '30000\n');
  write('class/hwmon/hwmon2/temp2_label', 'Ambient\n');
  write('class/hwmon/hwmon2/temp2_input', '99000\n');
  write('class/thermal/thermal_zone0/type', 'acpitz\n');
  write('class/thermal/thermal_zone0/temp', '99000\n');
  const info = systemInfo(root, { proc: root, sys: root });
  assert.equal(info.ram.available, 3 * 1024 ** 3);
  assert.equal(info.ram.total, 8 * 1024 ** 3);
  assert.ok(info.disk.total > 0);
  assert.equal(info.cpu, 50);
  assert.equal(info.gpu, 61);
  assert.match(systemSummary(info), /RAM 3\.0 GiB available.*CPU 50°C/);
  assert.match(systemDetails(info), /GPU temperature: 61°C/);
  assert.match(systemSummary(info, true), /RAM 63%.*CPU 50°.*GPU 61°/);
  write('class/hwmon/hwmon1/temp1_input', '');
  assert.equal(systemInfo(root, { proc: root, sys: root }).gpu, 30);
  assert.match(systemDashboard(info, 21), /█████░░░  63% used/);
  const missing = systemInfo(path.join(root, 'missing'), { proc: root, sys: path.join(root, 'missing') });
  assert.match(systemDetails(missing), /Project filesystem: unavailable/);
  assert.match(systemDetails(missing), /CPU temperature: unavailable/);
  assert.doesNotMatch(systemSummary(missing), /CPU|Disk/);
});

test('usage meters fill in proportion to used capacity', () => {
  assert.equal(usageBar({ available: 75, total: 100 }, 8), '██░░░░░░  25% used');
  assert.equal(usageBar({ available: 0, total: 100 }, 4), '████  100% used');
  assert.equal(usageBar({ available: 100, total: 100 }, 4), '░░░░  0% used');
  assert.equal(usageBar(undefined), '');
});

test('temperature backgrounds change independently at each CPU and GPU boundary', () => {
  const palette = ['#005f5f', '#ffd700', '#ff8700', '#ff5f5f'];
  assert.deepEqual([64, 65, 80, 90].map(value => temperatureBackground('CPU', value)), palette);
  assert.deepEqual([59, 60, 75, 85].map(value => temperatureBackground('GPU', value)), palette);
  assert.equal(temperatureBackground('GPU', undefined), undefined);
  const red = temperatureBackground('CPU', 90);
  const foreground = contrastText(red);
  assert.equal(foreground, '#000000');
  assert.equal(indexedColor(foreground), 16);
  assert.ok(contrastRatio(red, foreground) >= 7);
});
