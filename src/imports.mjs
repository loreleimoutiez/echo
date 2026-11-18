import { constants, openSync, closeSync, fstatSync, readSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const forbiddenControls = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/;

function localText(cwd, filename, extensions, limit) {
  if (!filename || !extensions.includes(path.extname(filename).toLowerCase())) {
    throw Error(`Choose a local ${extensions.join(' or ')} file.`);
  }
  return readBoundedUtf8(path.resolve(cwd, filename), limit);
}

export function readBoundedUtf8(filename, limit, { ignoreBOM = false } = {}) {
  const fd = openSync(filename, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.size > limit) throw Error(`Choose a regular file of at most ${limit} bytes.`);
    const bytes = Buffer.alloc(limit + 1);
    let length = 0;
    while (length < bytes.length) {
      const count = readSync(fd, bytes, length, bytes.length - length, null);
      if (!count) break;
      length += count;
    }
    if (length > limit) throw Error(`The file exceeds ${limit} bytes.`);
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM }).decode(bytes.subarray(0, length));
  } finally {
    closeSync(fd);
  }
}

function boundedText(value, label, limit, multiline = false) {
  if (typeof value !== 'string' || !value.isWellFormed() || !value.trim()
    || value.length > limit || forbiddenControls.test(value)
    || (!multiline && /[\r\n\t]/.test(value))) {
    throw Error(`${label} must contain 1 to ${limit} characters of valid text.`);
  }
  return value.trim();
}

export function personaText(value) {
  return boundedText(value, 'Personality', 4000, true);
}

export function readPersona(cwd, filename) {
  const raw = localText(cwd, filename, ['.md', '.markdown', '.json'], 16_000);
  if (path.extname(filename).toLowerCase() !== '.json') return { instructions: personaText(raw) };
  return parsePersona(raw);
}

function parsePersona(raw) {
  let profile;
  try {
    profile = JSON.parse(raw);
  } catch {
    throw Error('The personality profile must be valid JSON.');
  }
  fields(profile, ['version', 'name', 'instructions', 'voiceId']);
  if (profile.version !== 1) throw Error('The personality profile version must be 1.');
  return {
    name: boundedText(profile.name, 'Profile name', 120),
    instructions: personaText(profile.instructions),
    ...(Object.hasOwn(profile, 'voiceId') ? { voiceId: voiceId(profile.voiceId) } : {}),
  };
}

export function voiceId(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) throw Error('Enter a voice ID of up to 128 letters, digits, underscores, or hyphens.');
  return value;
}

function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !allowed.includes(key))) {
    throw Error(`Expected an object with these fields: ${allowed.join(', ')}.`);
  }
}

export function bookDetails({ title, scope }) {
  if (scope !== 'personal' && scope !== 'project') throw Error('Scope must be personal or project.');
  return { title: boundedText(title, 'Book title', 120), scope };
}

export function loreEntry(value) {
  fields(value, ['title', 'text', 'keywords']);
  const { title, text, keywords } = value;
  if (!Array.isArray(keywords) || keywords.length > 20) throw Error('Keywords must be an array of up to 20 strings.');
  return {
    title: boundedText(title, 'Entry title', 120),
    text: boundedText(text, 'Entry text', 1500, true),
    keywords: keywords.map(keyword => {
      const text = boundedText(keyword, 'Keyword', 80);
      if (text.includes(',')) throw Error('A keyword cannot contain a comma.');
      if (!text.replace(/\p{M}/gu, '').trim()) throw Error('A keyword must contain searchable text.');
      return text;
    }),
  };
}

export function parseLorebook(raw) {
  const value = JSON.parse(raw);
  fields(value, ['title', 'scope', 'entries']);
  const details = bookDetails(value);
  if (!Array.isArray(value.entries) || !value.entries.length || value.entries.length > 50) {
    throw Error('A lorebook must contain 1 to 50 entries.');
  }
  return { ...details, entries: value.entries.map(loreEntry) };
}

export function readLorebook(cwd, filename) {
  return parseLorebook(localText(cwd, filename, ['.json'], 128_000));
}

function writeExport(cwd, filename, value, validate, limit) {
  if (!filename || path.extname(filename).toLowerCase() !== '.json') {
    throw Error('Enter a new .json file path.');
  }
  const json = JSON.stringify(value) + '\n';
  if (Buffer.byteLength(json) > limit) throw Error(`The export exceeds ${limit} bytes.`);
  validate(json);
  writeFileSync(path.resolve(cwd, filename), json, { flag: 'wx', mode: 0o600 });
}

export function exportPersona(cwd, filename, { name, instructions, voiceId }) {
  writeExport(cwd, filename, { version: 1, name: name || 'Echo', instructions, voiceId }, parsePersona, 16_000);
}

export function exportLorebook(cwd, filename, book) {
  writeExport(cwd, filename, book, parseLorebook, 128_000);
}
