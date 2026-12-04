import { execFile } from 'node:child_process';
import { realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const maxPages = 30;
const maxTextBytes = 24000;

function documentPath(value) {
  let filename = value.trim();
  if (filename.startsWith("'") && filename.endsWith("'")) {
    filename = filename.slice(1, -1).replaceAll("'\\''", "'");
  } else if (filename.startsWith('"') && filename.endsWith('"')) {
    filename = filename.slice(1, -1).replace(/\\([\\"$\x60])/g, '$1');
  } else {
    filename = filename.replace(/\\([\s\\'"$#()[\]{}&;!])/g, '$1');
  }
  if (filename.startsWith('file://')) return fileURLToPath(filename);
  if (filename.startsWith('~/')) return path.join(homedir(), filename.slice(2));
  return filename;
}

export function droppedPDF(text) {
  if (/[\r\n]/.test(text)) return false;
  try {
    const filename = documentPath(text);
    return /^(?:\/|\.{1,2}\/)/.test(filename) && /\.pdf$/i.test(filename);
  } catch {
    return false;
  }
}

export function droppedPDFs(text) {
  const files = text.trim().match(/'(?:[^']|'\\'')*'|"(?:[^"\\]|\\.)*"|(?:[^\s\\]|\\.)+/g) ?? [];
  if (files.length > 1 && files.every(droppedPDF)) return files;
  if (/[\r\n]/.test(text) && text.trim().split(/\r?\n/).every(droppedPDF)) return text.trim().split(/\r?\n/);
  return droppedPDF(text) ? [text] : [];
}

export async function readChatPDF(value, cwd, { first = 1, last = first + maxPages - 1, signal, textLimit = maxTextBytes, includeAllPages = false } = {}) {
  if (!value.trim()) throw Error('Enter a PDF file path.');
  if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || first < 1 || last < first || last - first >= maxPages) {
    throw Error('Choose an ascending range of up to 30 pages.');
  }
  const filename = documentPath(value);
  if (!/\.pdf$/i.test(filename)) throw Error('Choose a PDF file.');
  let resolved;
  try {
    resolved = await realpath(path.resolve(cwd, filename));
    const info = await stat(resolved);
    if (!info.isFile()) throw Error('Not a file.');
    if (info.size > 50 * 1024 * 1024) throw Error('large');
  } catch (error) {
    if (error.message === 'large') throw Error('Choose a PDF of 50 MiB or less.');
    throw Error('Echo could not open that PDF. Check the path and permissions.');
  }
  let output;
  try {
    ({ stdout: output } = await execute('pdftotext', [...(includeAllPages ? [] : ['-f', String(first), '-l', String(last)]), '-layout', '-enc', 'UTF-8', resolved, '-'],
      { signal, timeout: 15000, maxBuffer: 16 * 1024 * 1024 }));
  } catch (error) {
    if (signal?.aborted) throw Error('Attachment cancelled.');
    if (error.code === 'ENOENT') throw Error('Install pdftotext (Poppler) to attach PDFs.');
    if (error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' || error.killed) {
      throw Error('The PDF took too long or produced too much text. Try splitting the PDF into smaller files.');
    }
    throw Error('Echo could not extract that PDF range. Check the page numbers or whether the PDF requires a password.');
  }
  const extracted = output.replace(/\f\s*$/, '').split('\f')
    .map(text => text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '').trim());
  const pages = includeAllPages ? extracted.slice(first - 1, last) : extracted;
  let text = '';
  let lastPage = first;
  let truncated = false;
  for (const [index, page] of pages.entries()) {
    if (!page) continue;
    const chunk = `${text ? '\n\n' : ''}[Page ${first + index}]\n${page}`;
    const available = textLimit - Buffer.byteLength(text);
    if (Buffer.byteLength(chunk) > available) {
      if (available > 50) text += Buffer.from(chunk).subarray(0, available).toString('utf8').replace(/\uFFFD$/, '');
      if (available > 50) lastPage = first + index;
      truncated = true;
      break;
    }
    text += chunk;
    lastPage = first + index;
  }
  if (!text) throw Error('No selectable text was found in that PDF range. Scanned pages need OCR first.');
  return { name: path.basename(filename), firstPage: first, lastPage, truncated, text,
    ...(includeAllPages ? { pages: extracted } : {}) };
}
