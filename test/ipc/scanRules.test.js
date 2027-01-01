// The Scan rules journey through the real IPC handlers (fake Electron): pick rules, restart, detect, scan, see what was used.
// This is the part of the reported problems that does not need a window, so it runs on every machine, in seconds.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const scanRules = require('../../lib/scanRules');
const { installValidation } = require('../../lib/ipc/validate');
const schemas = require('../../lib/ipc/schemas');

const fixtures = path.join(__dirname, '..', 'fixtures');
const books = path.join(fixtures, 'graphql-spring-sample');

/** Starts the handlers on a profile folder. Calling boot again with the same folder is a restart of the app. */
function boot(profile) {
  const handlers = {};
  const original = Module._load;
  const ipcMain = { handle: (n, h) => { handlers[n] = h; } };
  // Every call goes through the same payload check as in the app, so a field the check does not allow fails here too.
  installValidation(ipcMain, schemas);
  const electron = { app: {}, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, ipcMain, Menu: {}, nativeTheme: {}, session: {} };
  Module._load = function (request, ...args) { return request === 'electron' ? electron : original.call(this, request, ...args); };
  const ctx = {
    scanRulesFile: path.join(profile, 'scan-rules.json'),
    graphqlRulesFile: path.join(profile, 'graphql-rules.json'),
    scanRulesSelectionFile: path.join(profile, 'scan-rules-selection.json'),
    githubCacheDir: path.join(profile, 'github-scans'),
    githubClonesDir: path.join(profile, 'github-clones'),
    preferencesFile: path.join(profile, 'preferences.json'),
    savedPreferences: () => require('../../lib/preferences').load(path.join(profile, 'preferences.json')),
    safeParse: (text) => { try { return JSON.parse(text); } catch { return null; } },
    afterScanDocs: async () => ({ status: 'skipped' }),
    rememberWorkspaceSnapshot: () => null,
    reconcileSavedLibrary: () => undefined,
    workspaceOperations: () => [],
    saveLastSnapshot: () => undefined,
    withKnownEnvironments: (s) => s,
  };
  try { require('../../lib/ipc/scan')(ctx); } finally { Module._load = original; }
  return { call: (name, input) => handlers[name]({}, input), handlers };
}
const profileDir = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-ipc-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const preset = (view, id) => [...view.presets, ...view.graphqlPresets].find((p) => p.id === id).rules;
const scanBooks = (app, extra = {}) => app.call('github:scan', { mode: 'folder', sources: [{ repo: books, service: 'books-service' }], generateDocs: false, ...extra });

test('a fresh profile shows the defaults, and says GraphQL rules are automatic', async (t) => {
  const app = boot(profileDir(t));
  const view = await app.call('scanRules:get');
  assert.equal(view.selection.last, 'http');
  assert.deepEqual([view.selection.http.presetId, view.selection.http.explicit], ['spring', false]);
  assert.deepEqual([view.selection.graphql.presetId, view.selection.graphql.explicit], ['graphql-dgs', false]);
  assert.ok(view.graphqlPresets.length >= 5);
});

test('REPORTED BUG: the GraphQL preset a user saves is still selected when Settings is opened again, also after a restart', async (t) => {
  const profile = profileDir(t);
  let app = boot(profile);
  const first = await app.call('scanRules:get');
  const saved = await app.call('scanRules:save', { rules: preset(first, 'graphql-spring'), presetId: 'graphql-spring' });
  assert.equal(saved.ok, true);
  assert.equal(saved.rules.kind, 'graphql', 'the reply carries the rules that were saved, not the REST rules');
  assert.equal(saved.selection.last, 'graphql');
  for (const run of [app, boot(profile)]) {
    const view = await run.call('scanRules:get');
    assert.equal(view.selection.last, 'graphql');
    assert.deepEqual([view.selection.graphql.presetId, view.selection.graphql.explicit, view.selection.graphql.modified], ['graphql-spring', true, false]);
    assert.equal(view.graphqlRules.name, 'Spring for GraphQL');
    assert.equal(view.selection.http.presetId, 'spring', 'REST rules were not touched');
  }
  app = boot(profile);
  const edited = { ...preset(await app.call('scanRules:get'), 'graphql-spring'), selection: { defaultDepth: 3, autoUnwrap: ['content'], maxFields: 100 } };
  assert.equal((await app.call('scanRules:save', { rules: edited, presetId: 'graphql-spring' })).ok, true);
  const after = await boot(profile).call('scanRules:get');
  assert.deepEqual([after.selection.graphql.presetId, after.selection.graphql.modified], ['graphql-spring', true], 'edited rules stay on their preset and are marked edited');
});

test('a REST preset is remembered the same way, and a broken rule set is refused without changing anything', async (t) => {
  const profile = profileDir(t);
  const app = boot(profile);
  const view = await app.call('scanRules:get');
  assert.equal((await app.call('scanRules:save', { rules: preset(view, 'nestjs'), presetId: 'nestjs' })).ok, true);
  const again = await boot(profile).call('scanRules:get');
  assert.deepEqual([again.selection.last, again.selection.http.presetId], ['http', 'nestjs']);
  const broken = await app.call('scanRules:save', { rules: { ...preset(view, 'graphql-dgs'), rootTypes: undefined, schema: { ...preset(view, 'graphql-dgs').schema, rootTypes: { query: '' } } }, presetId: 'graphql-dgs' });
  assert.equal(broken.ok, false);
  assert.ok(broken.problems.length > 0);
  assert.equal((await boot(profile).call('scanRules:get')).selection.graphql.explicit, false);
});

test('Detect from a folder names the rules that fit and whether they are already chosen', async (t) => {
  const app = boot(profileDir(t));
  const found = await app.call('scanRules:suggest', { folder: books });
  assert.equal(found.ok, true);
  assert.equal(found.projects.length, 1);
  assert.deepEqual([found.projects[0].graphql.presetId, found.projects[0].graphql.matchesCurrent, found.projects[0].operations], ['graphql-spring', false, 3]);
  const view = await app.call('scanRules:get');
  await app.call('scanRules:save', { rules: preset(view, 'graphql-spring'), presetId: 'graphql-spring' });
  assert.equal((await app.call('scanRules:suggest', { folder: books })).projects[0].graphql.matchesCurrent, true);
  assert.equal((await app.call('scanRules:suggest', { folder: 'relative/path' })).ok, false);
  assert.equal((await app.call('scanRules:suggest', { folder: path.join(books, 'pom.xml') })).ok, false);
  assert.equal((await app.call('scanRules:suggest', { folder: path.join(books, 'missing') })).ok, false);
});

test('REPORTED BUG: scanning a GraphQL-only Spring Boot project works, from the same IPC call the app makes', async (t) => {
  const app = boot(profileDir(t));
  const found = await app.call('projects:findLocal', { folder: books });
  assert.equal(found.ok, true);
  assert.equal(found.projects.length, 1, 'the project is listed, so the scan can start');
  const result = await scanBooks(app);
  assert.equal(result.ok, true, JSON.stringify(result.problems));
  const ops = JSON.parse(result.text).operations;
  assert.deepEqual(ops.map((o) => o.graphql.field).sort(), ['addBook', 'book', 'books']);
  assert.deepEqual(ops.find((o) => o.graphql.field === 'book').graphql.permissions, ['book:read']);
  assert.equal(result.report.rulesUsed.graphql, 'Spring for GraphQL');
  assert.equal(result.report.ruleSuggestions[0].applied, true);
});

test('chosen rules are used and a better fit is suggested, a new choice is never answered from an old scan, and the same choice is cached', async (t) => {
  const profile = profileDir(t);
  const app = boot(profile);
  // "Only the rules I choose": the default (Automatic) fits rules to each project by itself.
  require('../../lib/preferences').save(path.join(profile, 'preferences.json'), { scanMode: 'chosen' });
  const auto = await scanBooks(app);
  assert.equal(auto.cached, false);
  assert.equal((await scanBooks(app)).cached, true, 'same rules, same answer');
  const view = await app.call('scanRules:get');
  await app.call('scanRules:save', { rules: preset(view, 'graphql-dgs'), presetId: 'graphql-dgs' });
  const chosen = await scanBooks(app);
  assert.equal(chosen.cached, false, 'choosing rules is a new scan');
  assert.equal(chosen.report.rulesUsed.graphql, 'Spring Boot GraphQL (Netflix DGS)');
  assert.deepEqual(chosen.report.ruleSuggestions.map((s) => [s.presetId, s.applied]), [['graphql-spring', false]]);
  await app.call('scanRules:save', { rules: preset(view, 'graphql-spring'), presetId: 'graphql-spring' });
  const fitted = await scanBooks(app);
  assert.equal(fitted.cached, false);
  assert.deepEqual(fitted.report.ruleSuggestions, []);
  assert.deepEqual(JSON.parse(fitted.text).operations.find((o) => o.graphql.field === 'book').graphql.permissions, ['book:read']);
});

test('cancelling and bad input are handled', async (t) => {
  const app = boot(profileDir(t));
  assert.deepEqual(await app.call('github:scanCancel'), { ok: true, running: false });
  assert.equal((await app.call('github:scan', { mode: 'folder', sources: [] })).ok, false);
  assert.equal((await app.call('github:scan', { mode: 'folder', sources: [{ repo: 'relative', service: 'x' }] })).ok, false);
  assert.equal(scanRules.hasSavedGraphqlRules(null), false);
});

test('the scan request the window sends (with the parts left out of each project) passes the payload check and scans', async (t) => {
  const app = boot(profileDir(t));
  const mixed = path.join(fixtures, 'mixed-spring-sample');
  const found = await app.call('projects:findLocal', { folder: mixed });
  const body = (exclude) => ({ mode: 'folder', sources: found.projects.map((p) => ({ repo: p.absolute, service: p.name, exclude })), splitProjects: false, generateDocs: false, refresh: true });
  const count = (r) => { const ops = JSON.parse(r.text).operations; return { rest: ops.filter((o) => !o.graphql).length, graphql: ops.filter((o) => o.graphql).length }; };
  const both = await app.call('github:scan', body([]));
  assert.equal(both.ok, true, JSON.stringify(both));
  assert.deepEqual(count(both), { rest: 2, graphql: 3 });
  const restOnly = await app.call('github:scan', body(['graphql']));
  assert.deepEqual(count(restOnly), { rest: 2, graphql: 0 });
  assert.equal(restOnly.cached, false, 'leaving a part out is a new scan, not an answer from the old one');
  const graphqlOnly = await app.call('github:scan', body(['rest']));
  assert.deepEqual(count(graphqlOnly), { rest: 0, graphql: 3 });
  assert.throws(() => app.call('github:scan', { mode: 'folder', sources: [{ repo: found.projects[0].absolute, service: 'x', exclude: ['soap'] }] }), /not valid/);
});
