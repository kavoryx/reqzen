// Workspace folders (S67) through the real main process: export, look, import without deleting, and secrets never written.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadMain } = require('../helpers/loadMain');

const tmp = (t, prefix) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const boot = async (t) => loadMain({ userData: tmp(t, 'reqzen-ws-') });
const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));

async function seed(app) {
  await app.call('env:save', { name: 'Lab', baseUrl: 'http://lab.example.test:8080', production: false, enabled: true });
  await app.call('variables:save', { name: 'region', value: 'eu', byEnvironment: {} });
  await app.call('variables:save', { name: 'apiToken', value: 'FAKE-token-value-1234567890', byEnvironment: {} });
  await app.call('customRequests:save', { request: { name: 'Health', method: 'GET', url: 'http://lab.example.test:8080/health', auth: 'none', query: [], headers: [], body: '' } });
}

test('export writes plain files, leaves secrets out and says what it left out', async (t) => {
  const app = await boot(t);
  await seed(app);
  const folder = tmp(t, 'reqzen-ws-out-');
  app.chooseFolder(folder);
  const result = await app.call('workspaceFolder:export', {});
  assert.equal(result.ok, true);
  assert.ok(result.written >= 3);
  assert.ok(result.omitted.length >= 1);
  const text = walk(folder).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  assert.ok(!text.includes('FAKE-token-value-1234567890'));
  assert.ok(fs.existsSync(path.join(folder, 'workspace.json')));
  const again = await app.call('workspaceFolder:export', {});
  assert.equal(again.written, 0);
  assert.equal(again.removed, 0);
});

test('blocking mode refuses to write when a secret would be saved', async (t) => {
  const app = await boot(t);
  await seed(app);
  const folder = tmp(t, 'reqzen-ws-out-');
  app.chooseFolder(folder);
  const result = await app.call('workspaceFolder:export', { onFinding: 'block' });
  assert.equal(result.ok, false);
  assert.equal(fs.readdirSync(folder).length, 0);
});

test('a cancelled folder dialog changes nothing', async (t) => {
  const app = await boot(t);
  app.chooseFolder(null);
  assert.deepEqual(await app.call('workspaceFolder:export', {}), { ok: false, cancelled: true });
  assert.deepEqual(await app.call('workspaceFolder:preview'), { ok: false, cancelled: true });
});

test('look then import adds what is new into another profile and deletes nothing', async (t) => {
  const first = await boot(t);
  await seed(first);
  const folder = tmp(t, 'reqzen-ws-out-');
  first.chooseFolder(folder);
  assert.equal((await first.call('workspaceFolder:export', {})).ok, true);

  const second = await boot(t);
  await second.call('env:save', { name: 'Mine', baseUrl: 'http://mine.example.test', production: false, enabled: true });
  second.chooseFolder(folder);
  const looked = await second.call('workspaceFolder:preview');
  assert.equal(looked.ok, true);
  assert.equal(looked.counts.environments, 1);
  assert.equal(looked.newItems.environments, 1);
  const stale = await second.call('workspaceFolder:import', { id: 'workspace-not-the-one', mode: 'add' });
  assert.equal(stale.ok, false);
  const done = await second.call('workspaceFolder:import', { id: looked.id, mode: 'add' });
  assert.equal(done.ok, true);
  assert.ok(done.added >= 2);
  const envs = await second.call('env:list');
  const names = (envs.yours || envs.environments || []).map((e) => e.name).sort();
  assert.ok(names.includes('Mine') && names.includes('Lab'));
  const repeat = await second.call('workspaceFolder:preview');
  const again = await second.call('workspaceFolder:import', { id: repeat.id, mode: 'add' });
  assert.equal(again.added, 0);
});

test('a folder that is not a workspace is explained, and the rescan report is empty before any rescan', async (t) => {
  const app = await boot(t);
  const folder = tmp(t, 'reqzen-ws-empty-');
  app.chooseFolder(folder);
  const looked = await app.call('workspaceFolder:preview');
  assert.equal(looked.ok, false);
  assert.ok(Array.isArray(looked.problems) && looked.problems.length > 0);
  assert.deepEqual(await app.call('workspaceFolder:rescanReport'), { ok: true, report: null });
});
