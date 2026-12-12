'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { createFlags } = require('../../lib/flags');
const { good, poor, bare } = require('./helpers');

function boot(t, { flag = true, model = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-ready-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const handlers = {};
  const original = Module._load;
  Module._load = function (request, ...args) { return request === 'electron' ? { ipcMain: { handle: (n, h) => { handlers[n] = h; } } } : original.call(this, request, ...args); };
  const ctx = {
    flags: createFlags({ build: 'release', overrides: { readiness: flag } }),
    readinessEditsFile: path.join(dir, 'readiness-edits.json'),
    currentView: () => ({ operations: [good(), poor(), bare()] }),
    modelReady: async () => (model ? { ok: true } : { ok: false, reason: 'No model.' }),
    docChat: () => ({ chat: model || (async () => '') }),
  };
  try { require('../../lib/ipc/readiness')(ctx); } finally { Module._load = original; }
  return { call: (name, input) => handlers[name]({}, input), ctx, dir };
}

test('every channel refuses while the flag is off, and the status says so', async (t) => {
  const { call } = boot(t, { flag: false });
  assert.deepEqual(await call('readiness:status'), { enabled: false });
  for (const name of ['score', 'suggest', 'accept', 'undo', 'export']) assert.equal((await call(`readiness:${name}`, { revisionIds: ['x'], revisionId: 'x', edit: { summary: 'x'.repeat(10) }, kind: 'llms' })).ok, false, name);
});

test('score, suggest, accept, undo: the score rises on accept and returns exactly on undo; nothing is saved by suggest', async (t) => {
  const { call, ctx } = boot(t);
  const start = await call('readiness:score');
  assert.equal(start.ok, true);
  const base = start.report.overall;
  const suggest = await call('readiness:suggest', { revisionIds: ['rev-poor', 'rev-good'] });
  assert.equal(suggest.suggestions.length, 1, 'the documented operation gets nothing');
  assert.equal(suggest.suggestions[0].aiGenerated, false);
  assert.equal(fs.existsSync(ctx.readinessEditsFile), false, 'a suggestion is not saved until it is accepted');
  assert.equal((await call('readiness:score')).report.overall, base);
  const s = suggest.suggestions[0];
  const accepted = await call('readiness:accept', { revisionId: s.revisionId, edit: s.edit });
  assert.ok(accepted.report.overall > base);
  assert.equal(accepted.edits['rev-poor'].origin, 'template');
  assert.ok(fs.existsSync(ctx.readinessEditsFile));
  assert.equal((await call('readiness:suggest', { revisionIds: ['rev-poor'] })).suggestions[0].accepted, true, 'a suggestion for an accepted operation says so');
  const undone = await call('readiness:undo', { revisionId: 'rev-poor' });
  assert.equal(undone.report.overall, base);
  assert.deepEqual(undone.edits, {});
  assert.equal((await call('readiness:undo', { revisionId: 'rev-poor' })).ok, false);
});

test('accept refuses unknown operations and empty edits', async (t) => {
  const { call } = boot(t);
  assert.equal((await call('readiness:accept', { revisionId: 'nope', edit: { summary: 'A real summary here' } })).ok, false);
  assert.equal((await call('readiness:accept', { revisionId: 'rev-poor', edit: { unknown: 'x' } })).ok, false);
});

test('the model is used only when asked for and reachable; otherwise factual wording and a note', async (t) => {
  const down = boot(t);
  const noModel = await down.call('readiness:suggest', { revisionIds: ['rev-poor'], useAi: true });
  assert.equal(noModel.aiUsed, false);
  assert.match(noModel.note, /AI is unavailable/);
  let asked = 0;
  const up = boot(t, { model: async () => { asked++; return JSON.stringify({ summary: 'Places an order for an item', description: 'Places an order for an item with a quantity and a note.', parameters: { qty: 'How many units to order.' } }); } });
  const without = await up.call('readiness:suggest', { revisionIds: ['rev-poor'] });
  assert.equal(asked, 0, 'no model call unless the user asked');
  assert.equal(without.suggestions[0].origin, 'template');
  const withAi = await up.call('readiness:suggest', { revisionIds: ['rev-poor'], useAi: true });
  assert.equal(asked, 1);
  assert.equal(withAi.suggestions[0].aiGenerated, true);
  assert.equal((await up.call('readiness:accept', { revisionId: 'rev-poor', edit: withAi.suggestions[0].edit })).edits['rev-poor'].origin, 'ai');
});

test('exports are built from the catalog with accepted edits and checked before they are returned', async (t) => {
  const { call } = boot(t);
  const s = (await call('readiness:suggest', { revisionIds: ['rev-poor'] })).suggestions[0];
  await call('readiness:accept', { revisionId: 'rev-poor', edit: s.edit });
  const llms = await call('readiness:export', { kind: 'llms' });
  assert.equal(llms.name, 'llms.txt');
  assert.match(llms.content, /- `POST \/Orders\/doIt`: Creates do it\./, 'a one-word summary is replaced by one built from the method and path');
  const tools = await call('readiness:export', { kind: 'tools' });
  assert.ok(Array.isArray(JSON.parse(tools.content)));
  const api = await call('readiness:export', { kind: 'openapi', serviceName: 'Shop' });
  assert.equal(JSON.parse(api.content).openapi, '3.0.3');
  assert.match(api.content, /Query parameters: qty/);
  assert.equal((await call('readiness:export', { kind: 'zip' })).ok, false);
});
