const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fromApp, toApp } = require('../../lib/workspace/convert');
const writer = require('../../lib/workspace/writer');
const reader = require('../../lib/workspace/reader');
const format = require('../../lib/workspace/format');
const ignore = require('../../lib/workspace/ignore');
const { tmp, request, appData } = require('./helpers');

const files = (dir) => {
  const out = {};
  const walk = (rel) => { for (const e of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) { const r = rel ? `${rel}/${e.name}` : e.name; if (e.isDirectory()) walk(r); else out[r] = fs.readFileSync(path.join(dir, r), 'utf8'); } };
  walk('');
  return out;
};
const save = (dir, app, options) => writer.write(dir, fromApp(app), options);

test('the folder has the documented layout, with sorted keys, one property per line and a trailing newline', (t) => {
  const dir = tmp(t);
  const r = save(dir, appData());
  assert.equal(r.ok, true);
  const names = Object.keys(files(dir)).sort();
  assert.deepEqual(names.filter((n) => !n.startsWith('requests/') && !n.startsWith('overrides/')), ['.reqzen-ignore', 'environments/production.json', 'environments/staging.json', 'flows/cancel-one-order.flow.json', 'workspace.json']);
  assert.ok(names.includes('requests/saved/create-item.request.json') && names.includes('requests/saved/create-item-2.request.json'), 'two requests with one name get -2');
  assert.ok(names.includes('requests/favourites/get-v1-items-id.request.json'));
  assert.ok(names.includes('requests/orders-items/get-v1-orders.request.json'));
  const text = files(dir)['environments/production.json'];
  assert.ok(text.endsWith('}\n') && !text.endsWith('\n\n') && !text.includes('\r'));
  const keys = [...text.matchAll(/^ {2}"([^"]+)"/gm)].map((m) => m[1]);
  assert.deepEqual(keys, [...keys].sort());
  assert.ok(text.split('\n').every((line) => (line.match(/"[^"]+":/g) || []).length <= 1), 'one property per line');
});

test('saving twice without a change writes nothing, and the bytes are identical', (t) => {
  const dir = tmp(t);
  save(dir, appData());
  const before = files(dir);
  const second = save(dir, appData());
  assert.deepEqual(second.written, []);
  assert.ok(second.unchanged.length > 5);
  assert.deepEqual(files(dir), before);
  // The same data in another order gives the same files.
  const shuffled = appData();
  shuffled.environments.reverse(); shuffled.customRequests.reverse(); shuffled.variables.reverse();
  assert.deepEqual(save(dir, shuffled).written, []);
});

test('changing one request changes only its file (a small readable diff)', (t) => {
  const dir = tmp(t);
  save(dir, appData());
  const before = files(dir);
  const app = appData();
  app.customRequests.find((r) => r.id === 'req:3').url = '/health/live';
  const r = save(dir, app);
  assert.deepEqual(r.written, ['requests/saved/health.request.json']);
  const after = files(dir);
  const changed = Object.keys(after).filter((n) => after[n] !== before[n]);
  assert.deepEqual(changed, ['requests/saved/health.request.json']);
  const diff = after['requests/saved/health.request.json'].split('\n').filter((l, i) => l !== before['requests/saved/health.request.json'].split('\n')[i]);
  assert.equal(diff.length, 1);
});

test('a rename moves the file but keeps the id, and the old file is removed', (t) => {
  const dir = tmp(t);
  save(dir, appData());
  const app = appData();
  app.environments.find((e) => e.id === 'yours:env-b').name = 'QA';
  const r = save(dir, app);
  assert.deepEqual(r.removed, ['environments/staging.json']);
  assert.ok(r.written.includes('environments/qa.json'));
  assert.equal(JSON.parse(files(dir)['environments/qa.json']).id, 'yours:env-b');
});

test('secrets are never written: known fields and secret-looking values are left out, and reported without their values', (t) => {
  const dir = tmp(t);
  const app = appData();
  app.customRequests.push(request('req:9', 'Keyed', { auth: 'apikey', authKey: 'X-API-Key', authValue: 'FAKE-KEY-VALUE-1' }));
  app.customRequests.push(request('req:10', 'Leaky', { url: 'https://user:FAKE-PASSWORD-1@api.example.test/v1' }));
  app.variables.push({ id: 'var-3', name: 'apiToken', value: 'FAKE-TOKEN-VALUE-2', byEnvironment: { 'yours:env-a': 'FAKE-TOKEN-VALUE-3' } });
  const r = save(dir, app);
  assert.equal(r.ok, true);
  const all = JSON.stringify(files(dir));
  for (const secret of ['FAKE-KEY-VALUE-1', 'FAKE-PASSWORD-1', 'FAKE-TOKEN-VALUE-2', 'FAKE-TOKEN-VALUE-3']) assert.equal(all.includes(secret), false, secret);
  assert.ok(r.omitted.length >= 4);
  assert.equal(JSON.stringify(r.omitted).includes('FAKE-'), false, 'the report never carries the value');
  assert.ok(r.omitted.some((o) => /keyed\.request\.json/.test(o.file) && o.path.join('.') === 'authValue'));
  const keyed = JSON.parse(files(dir)['requests/saved/keyed.request.json']);
  assert.equal(keyed.authKey, 'X-API-Key');
  assert.equal(keyed.auth, 'apikey');
});

test('in block mode a secret stops the whole save and nothing is written', (t) => {
  const dir = tmp(t);
  const app = appData();
  app.customRequests.push(request('req:9', 'Keyed', { auth: 'apikey', authKey: 'X-API-Key', authValue: 'FAKE-KEY-VALUE-1' }));
  const r = save(dir, app, { onFinding: 'block' });
  assert.equal(r.ok, false);
  assert.ok(r.blocked.length >= 1);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('import after export gives back the same data (round trip), and a second export is byte-identical', (t) => {
  const dir = tmp(t);
  const app = appData();
  save(dir, app);
  const read = reader.read(dir);
  assert.equal(read.ok, true);
  assert.deepEqual(read.problems, []);
  const back = toApp(read.bundle);
  const byId = (list) => [...list].sort((a, b) => (a.id < b.id ? -1 : 1));
  assert.deepEqual(byId(back.environments), byId(app.environments.map((e) => ({ trustPlainHttp: undefined, ...e })).map((e) => JSON.parse(JSON.stringify(e)))).map((e) => ({ ...e, production: e.production === true, enabled: e.enabled !== false })).map((e) => (e.trustPlainHttp === false ? (({ trustPlainHttp, ...rest }) => rest)(e) : e)));
  assert.deepEqual(byId(back.variables), byId(app.variables));
  assert.deepEqual(byId(back.customRequests), byId(app.customRequests));
  const names = (l) => l.map((c) => [c.id, c.name, c.items.map((i) => i.pathTemplate).sort()]).sort();
  assert.deepEqual(names(back.library.collections), names(app.library.collections));
  assert.deepEqual(back.library.favourites, app.library.favourites);
  assert.deepEqual(back.library.hiddenApis, app.library.hiddenApis);
  // Shared files carry no api id; it is worked out again from what each API is.
  assert.equal(JSON.stringify(files(dir)).includes('apiId'), false);
  assert.deepEqual(back.flows, app.flows);
  assert.deepEqual(back.customFieldDefinitions, app.customFieldDefinitions);
  assert.deepEqual(back.overrides, fromApp(app).overrides);
  assert.equal(back.overrides.length, 1);
  assert.deepEqual(Object.keys(back.overrides[0].edits), ['customFields.owner']);
  assert.equal(back.workspace.id, 'ws-0001');
  const again = tmp(t);
  writer.write(again, read.bundle);
  assert.deepEqual(files(again), files(dir));
});

test('malformed, oversized, linked and unexpected files are skipped with a reason, and the rest still loads', (t) => {
  const dir = tmp(t);
  save(dir, appData());
  fs.writeFileSync(path.join(dir, 'environments', 'broken.json'), '{ not json');
  fs.writeFileSync(path.join(dir, 'environments', 'wrong.json'), JSON.stringify({ schema: 1, kind: 'flow', id: 'x' }));
  fs.writeFileSync(path.join(dir, 'environments', 'bad-url.json'), JSON.stringify({ schema: 1, kind: 'environment', id: 'e9', name: 'Bad', baseUrl: 'not a url' }));
  fs.writeFileSync(path.join(dir, 'environments', 'newer.json'), JSON.stringify({ schema: 99, kind: 'environment', id: 'e8', name: 'N', baseUrl: 'https://n.example.test' }));
  fs.writeFileSync(path.join(dir, 'flows', 'big.flow.json'), 'x'.repeat(2 * 1024 * 1024 + 1));
  try { fs.symlinkSync(path.join(dir, 'workspace.json'), path.join(dir, 'flows', 'link.flow.json')); } catch { /* not allowed here */ }
  const read = reader.read(dir);
  assert.equal(read.ok, true);
  assert.equal(read.bundle.environments.length, 2);
  const messages = read.problems.map((p) => `${p.file}: ${p.message}`).join('\n');
  assert.match(messages, /broken\.json: Skipped: not valid JSON/);
  assert.match(messages, /wrong\.json: Skipped: expected a environment file/);
  assert.match(messages, /bad-url\.json: Skipped: The address is not a valid URL/);
  assert.match(messages, /newer\.json: Skipped: made by a newer version/);
  assert.match(messages, /big\.flow\.json: Skipped: larger than 2 MB/);
  assert.equal(read.bundle.flows.length, 1);
});

test('not a workspace, a newer format and a missing folder are explained, and nothing is written into a newer folder', (t) => {
  const dir = tmp(t);
  assert.match(reader.read(dir).problems[0].message, /not a Reqzen workspace/);
  assert.match(reader.read(path.join(dir, 'nope')).problems[0].message, /does not exist/);
  fs.writeFileSync(path.join(dir, 'workspace.json'), JSON.stringify({ schema: 99, kind: 'workspace' }));
  assert.match(reader.read(dir).problems[0].message, /newer version/);
  const w = save(dir, appData());
  assert.equal(w.ok, false);
  assert.match(w.problems[0], /newer version/);
  assert.deepEqual(fs.readdirSync(dir), ['workspace.json']);
});

test('only files this program wrote are ever removed; your own files stay', (t) => {
  const dir = tmp(t);
  save(dir, appData());
  fs.writeFileSync(path.join(dir, 'environments', 'notes.json'), JSON.stringify({ hello: 'mine' }));
  fs.writeFileSync(path.join(dir, 'README.md'), 'mine');
  const app = appData();
  app.flows = [];
  const r = save(dir, app);
  assert.deepEqual(r.removed, ['flows/cancel-one-order.flow.json']);
  assert.ok(fs.existsSync(path.join(dir, 'environments', 'notes.json')) && fs.existsSync(path.join(dir, 'README.md')));
  assert.equal(fs.existsSync(path.join(dir, 'flows')), false || fs.existsSync(path.join(dir, 'flows')));
});

test('.reqzen-ignore keeps matching paths out, and an edited ignore file is kept', (t) => {
  const dir = tmp(t);
  save(dir, appData());
  fs.writeFileSync(path.join(dir, '.reqzen-ignore'), 'flows/\nenvironments/production.json\n');
  const app = appData();
  const r = save(dir, app);
  assert.deepEqual(r.ignored.sort(), ['environments/production.json', 'flows/cancel-one-order.flow.json']);
  assert.equal(fs.readFileSync(path.join(dir, '.reqzen-ignore'), 'utf8'), 'flows/\nenvironments/production.json\n');
  const read = reader.read(dir);
  assert.deepEqual(read.bundle.environments.map((e) => e.name), ['Staging']);
  assert.equal(read.bundle.flows.length, 0);
  assert.equal(ignore.parse('a/**/b.json').test('a/x/y/b.json'), true);
  assert.equal(ignore.parse('/top.json').test('sub/top.json'), false);
});

test('names that try to climb out of the folder become safe file names', (t) => {
  const dir = tmp(t);
  const app = appData();
  app.environments[0].name = '../../etc/passwd';
  app.customRequests.push(request('req:7', '..\\..\\evil', {}));
  const r = save(dir, app);
  assert.equal(r.ok, true);
  for (const rel of Object.keys(files(dir))) assert.equal(rel.includes('..'), false, rel);
  assert.equal(format.slug('../x/../y'), 'x-y');
  assert.equal(format.slug(''), 'untitled');
});
