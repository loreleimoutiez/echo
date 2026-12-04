import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { Store } from '../src/store.mjs';
import { droppedPDF, readChatPDF } from '../src/chat-document.mjs';

function pdf() {
  const content = 'BT /F1 16 Tf 50 100 Td (Report sample) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let file = '%PDF-1.4\n';
  const offsets = ['0000000000 65535 f \n'];
  for (const [index, object] of objects.entries()) {
    offsets.push(String(file.length).padStart(10, '0') + ' 00000 n \n');
    file += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  return file + `xref\n0 ${offsets.length}\n${offsets.join('')}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${file.length}\n%%EOF\n`;
}

test('PDF drops accept terminal path formats and extract real page text', async t => {
  const directory = mkdtempSync(path.join(tmpdir(), 'echo-pdf-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const filename = path.join(directory, 'Quarterly report.pdf');
  writeFileSync(filename, pdf());
  const second = path.join(directory, 'Second report.pdf');
  writeFileSync(second, pdf());
  assert.equal(droppedPDF(`'${filename}'`), true);
  assert.equal(droppedPDF(filename.replaceAll(' ', '\\ ')), true);
  assert.equal(droppedPDF(pathToFileURL(filename).href), true);
  assert.equal(droppedPDF('What do you think of report.pdf'), false);
  assert.equal(droppedPDF('/tmp/report.png'), false);
  if (spawnSync('pdftotext', ['-v']).error?.code === 'ENOENT') return t.skip('Poppler is unavailable.');
  assert.deepEqual(await readChatPDF(pathToFileURL(filename).href, directory), {
    name: 'Quarterly report.pdf', firstPage: 1, lastPage: 1, truncated: false,
    text: '[Page 1]\nReport sample',
  });
  await assert.rejects(readChatPDF(filename, directory, { first: 1, last: 31 }), /up to 30/);
  const codex = path.join(directory, 'codex');
  const awf = path.join(directory, 'awf');
  writeFileSync(path.join(directory, 'xclip'), '#!/bin/sh\ncat > copied-text\n', { mode: 0o700 });
  writeFileSync(codex, '#!/bin/sh\nexit 1\n', { mode: 0o700 });
  writeFileSync(awf, `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv;
const request = JSON.parse(args[args.indexOf('--input') + 1].slice('context='.length));
fs.appendFileSync('requests', JSON.stringify(request) + '\\n');
const storage = args[args.indexOf('--storage') + 1];
fs.mkdirSync(storage + '/states');
fs.writeFileSync(storage + '/states/abc.json', JSON.stringify({
  Status: 'completed', States: { reply: { JSON: { reply: 'Offline reply' } } },
}));
console.log('Workflow ID: abc');
`, { mode: 0o700 });
  const entry = new URL('../src/workspace.mjs', import.meta.url);
  const result = spawnSync(process.execPath, ['--disable-warning=ExperimentalWarning', entry.pathname, '_chat'], {
    cwd: directory,
    env: { ...process.env, PATH: directory + path.delimiter + process.env.PATH,
      ECHO_DATA_DIR: path.join(directory, 'data'), ECHO_CHAT_PROVIDER: 'codex', ECHO_TMUX_SOCKET: '',
      ECHO_CHAT_API_KEY: '', ELEVENLABS_API_KEY: '', DISPLAY: ':echo-test', WAYLAND_DISPLAY: '' },
    input: `'${filename}'\nWhat is in the report?\n'${filename}' '${second}'\nCompare both reports\nAnother question\n/copy\n/quit\n`,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /Attached Quarterly report.pdf/);
  assert.equal(readFileSync(path.join(directory, 'copied-text'), 'utf8'), 'Offline reply');
  const [attached, multiple, next] = readFileSync(path.join(directory, 'requests'), 'utf8').trim().split('\n').map(JSON.parse);
  assert.equal(attached.document.text, '[Page 1]\nReport sample');
  assert.equal(attached.document.name, 'Quarterly report.pdf');
  assert.deepEqual(multiple.document.map(file => file.name), ['Quarterly report.pdf', 'Second report.pdf']);
  assert.ok(multiple.document.every(file => file.text.includes('Report sample')));
  assert.equal(next.document, undefined);
  assert.ok(next.projectDocuments.some(page => page.text.includes('Report sample')));
  const store = new Store(path.join(directory, 'data'));
  t.after(() => store.close());
  store.saveProjectDocument(directory, 'lengthy', { name: 'Long report.pdf',
    pages: [...Array(34).fill('Short first section'), 'The rotor calibration is complete.'] }, 'source');
  const retrieved = store.projectDocumentContext(directory, 'rotor calibration', []);
  assert.deepEqual(retrieved.map(entry => [entry.name, entry.page]), [['Long report.pdf', 35]]);
  assert.deepEqual(store.projectDocumentContext('/another-project', 'rotor calibration', []), []);
  assert.equal(store.forgetProjectDocument(directory, 'lengthy'), true);
  assert.deepEqual(store.projectDocumentContext(directory, 'rotor calibration', []), []);
});
