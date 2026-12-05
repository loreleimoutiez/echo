import test from 'node:test';
import assert from 'node:assert/strict';
import { contextFor, serializeContext } from '../src/assistant-context.mjs';

const session = { id: 'echo', cwd: '/project', summary: 'Earlier decisions' };

test('AWF context drops oldest history first when Unicode exceeds the byte budget', () => {
  const history = Array.from({ length: 14 }, (_, index) => ({
    role: 'user', status: 'completed', text: `${index} ${'界'.repeat(1797)}`,
  }));
  const store = {
    get: () => 'Persona and preferences',
    card: () => ({ text: 'Product brief' }),
    getMessages: () => history,
    memories: () => Array.from({ length: 16 }, () => ({ scope: 'project', text: '界'.repeat(800) })),
    cards: () => Array.from({ length: 4 }, () => ({
      enabled: true, keywords: '', title: 'Reference', text: '界'.repeat(1500),
    })),
  };
  const message = '🙂'.repeat(3000);
  const context = contextFor(store, session, message, 'Current terminal output');
  assert.ok(Number.isFinite(Date.parse(context.clock.iso)));
  assert.equal(context.clock.timeZone, new Intl.DateTimeFormat().resolvedOptions().timeZone);
  const original = JSON.stringify(context);
  assert.ok(original.length < 110_000);
  assert.ok(Buffer.byteLength(original) > 110_000);

  const payload = serializeContext(context);
  const sent = JSON.parse(payload);
  assert.ok(Buffer.byteLength(`context=${payload}`) < 101_000);
  assert.ok(sent.history.length > 0 && sent.history.length < history.length);
  assert.deepEqual(sent, { ...context, history: context.history.slice(-sent.history.length) });
  assert.equal(JSON.stringify(context), original);
});

test('AWF context budgets JSON escapes and keeps the full current message', () => {
  const message = '\x00'.repeat(16_000);
  const context = {
    message,
    persona: 'Echo persona',
    productBrief: '🙂'.repeat(4000),
    project: session.cwd,
    userProfile: '',
    summary: '',
    history: [],
    references: [],
    memories: [],
  };
  const payload = serializeContext(context);
  const sent = JSON.parse(payload);
  assert.ok(Buffer.byteLength(payload) <= 100_000);
  assert.equal(sent.message, message);
  assert.equal(sent.persona, context.persona);
  assert.ok(sent.productBrief.length > 0 && sent.productBrief.length < context.productBrief.length);
  assert.ok(sent.productBrief.isWellFormed());
  assert.ok(context.productBrief.startsWith(sent.productBrief));
});

test('AWF context preserves ranked memory selection when it fits', () => {
  const store = {
    get: () => '',
    card: () => undefined,
    getMessages: () => [],
    memories: () => [
      { scope: 'personal', text: 'Other preference' },
      { scope: 'project', text: 'Other decision' },
      { scope: 'personal', text: 'Café preference' },
    ],
    cards: () => [],
  };
  const context = contextFor(store, session, 'cafe');
  assert.deepEqual(context.memories.map(memory => memory.text), [
    'Café preference', 'Other decision', 'Other preference',
  ]);
  assert.equal(serializeContext(context), JSON.stringify(context));
});

test('chat includes only the requested machine readings and omits them from handoffs', () => {
  const store = {
    get: () => '',
    card: () => undefined,
    getMessages: () => [],
    memories: () => [],
    cards: () => [],
  };
  const project = { ...session, cwd: process.cwd() };
  const ask = (message, options) => contextFor(store, project, message, undefined, options).system;
  const temperature = ask('Quelle est la température du CPU ?');
  assert.deepEqual(Object.keys(temperature), ['cpuCelsius']);
  assert.ok(temperature.cpuCelsius === null || Number.isFinite(temperature.cpuCelsius));
  const capacities = ask('Combien de RAM et d’espace disque reste-t-il ?');
  assert.ok(capacities.ramBytes.total > 0);
  assert.ok(capacities.projectFilesystemBytes.total > 0);
  assert.equal(ask('Tu te rappelles de moi ?'), undefined);
  assert.equal(ask('Quelle est la température du CPU ?', { handoff: true }), undefined);
});

test('memory questions retrieve the requested scope and the prior turn’s references', () => {
  const rows = [
    { id: 'personal', scope: 'personal', text: 'Prefers short replies' },
    { id: 'project', scope: 'project', text: 'The workspace is local-first' },
  ];
  const projectCard = { id: 'card', title: 'Storage', text: 'Use SQLite', enabled: true, keywords: 'storage' };
  const settings = new Map([
    ['lastMemories:echo', JSON.stringify([{ id: 'project', scope: 'project' }])],
    ['lastReferences:echo', JSON.stringify([{ id: 'card' }])],
  ]);
  const store = {
    get: key => settings.get(key) || '',
    card: () => undefined,
    getMessages: () => [],
    memories: () => rows,
    cards: () => [projectCard],
  };
  const personal = contextFor(store, session, 'Qu’est-ce que tu sais de moi ?');
  assert.equal(personal.memoryReview, 'personal');
  assert.deepEqual(personal.memories, [rows[0]]);
  const project = contextFor(store, session, 'What do you know about this project?');
  assert.equal(project.memoryReview, 'project');
  assert.deepEqual(project.memories, [rows[1]]);
  const previous = contextFor(store, session, 'Pourquoi tu me proposes ça ?');
  assert.equal(previous.memoryReview, 'previous');
  assert.deepEqual(previous.memories, [rows[1]]);
  assert.deepEqual(previous.references, [{ id: 'card', title: 'Storage', text: 'Use SQLite' }]);
});

test('the same Echo knowledge is discoverable by topic from another workspace conversation', () => {
  const personal = { id: 'personal', scope: 'personal', text: 'Prefers short replies' };
  const pet = { id: 'cat', scope: 'project', text: 'My cat is named Pixel.' };
  const local = { id: 'local', title: 'Local note', text: 'Local reference', keywords: '', enabled: 1 };
  const lore = { id: 'cat-lore', title: 'Pixel', text: 'Pixel is a tabby.', keywords: 'cat, chat', enabled: 1 };
  const unrelated = { id: 'other', title: 'Unrelated', text: 'Unrelated text', keywords: '', enabled: 1 };
  const store = {
    get: () => '', getMessages: () => [], card: () => undefined,
    memories: () => [personal], cards: () => [local],
    otherProjectMemories: () => [pet], otherProjectReferences: () => [lore, unrelated],
  };
  const session = { id: 'general', cwd: '/home', summary: '' };
  const related = contextFor(store, session, 'What is my cat named?');
  assert.ok(related.memories.some(item => item.id === pet.id));
  assert.deepEqual(related.references.map(row => row.id), [lore.id, local.id]);
  const unrelatedQuestion = contextFor(store, session, 'Hello, how are you?');
  assert.ok(!unrelatedQuestion.memories.some(item => item.id === pet.id));
  assert.deepEqual(unrelatedQuestion.references.map(row => row.id), [local.id]);
});
