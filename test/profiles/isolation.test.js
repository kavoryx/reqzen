// Profiles through the real main process (S74): nothing written in one profile is visible in another, a sensitive profile
// refuses hosted AI, and a switch is refused while a request is still running.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadMain } = require('../helpers/loadMain');
const slow = require('../fixtures/servers/slow');
const store = require('../../lib/profiles/store');

const boot = (userData) => loadMain({ userData, followSetPath: true });
const sandbox = (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-profiles-ipc-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  // main.js keeps its data in "<app data>/API Explorer"; the test uses that folder as the profile base.
  const base = path.join(root, 'API Explorer');
  fs.mkdirSync(base, { recursive: true });
  const previous = process.env.REQZEN_NO_RELAUNCH;
  process.env.REQZEN_NO_RELAUNCH = '1';
  t.after(() => { if (previous === undefined) delete process.env.REQZEN_NO_RELAUNCH; else process.env.REQZEN_NO_RELAUNCH = previous; });
  return base;
};
const tab = { id: 't1', workspaceId: 'ws-1', operationId: 'op-1', title: 'Get 1', dirty: true, draft: { environmentId: 'dev', values: {} } };

test('data saved in one profile is not visible in another, and is still there when the first returns', async (t) => {
  const base = sandbox(t);
  const first = await boot(base);
  assert.equal((await first.call('profile:list')).active, 'default');
  await first.call('variables:save', { name: 'itemId', value: 'item-1' });
  await first.call('preferences:save', { preferences: { mode: 'dark' } });
  await first.call('session:save', { session: { activeId: 't1', tabs: [tab] } });
  await first.call('env:save', { name: 'Local', baseUrl: 'http://127.0.0.1:1' });
  const made = await first.call('profile:create', { name: 'Client' });
  assert.equal(made.ok, true);
  const clientId = made.profiles.find((p) => p.name === 'Client').id;
  const switched = await first.call('profile:switch', { id: clientId });
  assert.equal(switched.ok, true);
  assert.equal(switched.restarting, false); // the test setting keeps this process
  assert.equal(store.load(base).active, clientId);

  const second = await boot(base);
  const listed = await second.call('profile:list');
  assert.equal(listed.active, clientId);
  assert.equal(listed.activeName, 'Client');
  assert.deepEqual((await second.call('variables:list')).variables || [], []);
  assert.deepEqual((await second.call('session:load')).session.tabs, []);
  assert.equal((await second.call('env:list')).yours.length, 0);
  assert.notEqual((await second.call('preferences:get')).mode, 'dark');
  await second.call('variables:save', { name: 'only', value: 'client' });
  // Whatever the second profile wrote is inside its own folder; the first profile's files were not touched.
  const own = path.join(base, 'profiles', clientId);
  assert.ok(fs.existsSync(path.join(own, 'variables.json')));
  assert.equal(JSON.parse(fs.readFileSync(path.join(base, 'variables.json'), 'utf8')).some((v) => v.name === 'only'), false);

  await second.call('profile:switch', { id: 'default' });
  const third = await boot(base);
  const names = ((await third.call('variables:list')).variables || []).map((v) => v.name);
  assert.deepEqual(names, ['itemId']);
  assert.equal((await third.call('session:load')).session.tabs.length, 1);
  assert.equal((await third.call('env:list')).yours.length, 1);
});

test('a sensitive profile refuses hosted AI providers, even if one was saved before the mark', async (t) => {
  const base = sandbox(t);
  const app = await boot(base);
  assert.equal((await app.call('docs:settings', { provider: 'claude' })).code, 'E_CONSENT_REQUIRED', 'a hosted provider needs the consent answer first');
  assert.equal((await app.call('consent:accept', { kind: 'hosted-ai', subject: 'claude', version: 1 })).ok, true);
  assert.equal((await app.call('docs:settings', { provider: 'claude' })).ok, true);
  assert.equal((await app.call('docs:get')).provider, 'claude');
  assert.equal((await app.call('docs:get')).profileSensitive, false);
  const made = await app.call('profile:setSensitive', { id: 'default', sensitive: true });
  assert.equal(made.sensitive, true);
  // The mark applies at once: the saved choice is no longer used, and a new choice is refused with a catalogue code.
  const after = await app.call('docs:get');
  assert.equal(after.provider, 'local');
  assert.equal(after.profileSensitive, true);
  for (const provider of ['claude', 'openai']) {
    const refused = await app.call('docs:settings', { provider });
    assert.equal(refused.ok, false);
    assert.equal(refused.code, 'E_PROFILE_SENSITIVE');
  }
  assert.equal((await app.call('docs:key', { provider: 'claude', key: 'FAKE-key' })).code, 'E_PROFILE_SENSITIVE');
  assert.equal((await app.call('models:probe', { provider: 'claude', model: 'm' })).code, 'E_PROFILE_SENSITIVE');
  assert.equal((await app.call('docs:settings', { provider: 'local' })).ok, true);
  // After a restart the profile is still sensitive and still local.
  const again = await boot(base);
  assert.equal((await again.call('docs:get')).provider, 'local');
  await again.call('profile:setSensitive', { id: 'default', sensitive: false });
  assert.equal((await again.call('docs:get')).provider, 'local'); // saved as local above
});

test('a switch is refused while a request is running, and works once it has finished', async (t) => {
  const base = sandbox(t);
  const server = await slow.start();
  t.after(() => server.close());
  const app = await boot(base);
  await app.call('env:save', { name: 'Local', baseUrl: server.url });
  const environmentId = (await app.call('env:list')).yours[0].id;
  const made = await app.call('profile:create', { name: 'Other' });
  const otherId = made.profiles.find((p) => p.name === 'Other').id;
  const operation = { operationId: 'op-1', serviceName: 'shop-service', httpMethod: 'GET', pathTemplate: '/x', summary: 'Slow', schemaComplete: true };
  const running = app.call('request:run', { method: 'GET', url: `${server.url}/x?ms=700`, headers: {}, body: null, environmentId, environmentName: 'Local', token: 'FAKE-token', confirmInsecure: true, operation, runId: 'run-1' });
  await new Promise((r) => setTimeout(r, 150));
  const busy = await app.call('profile:list');
  assert.equal(busy.work.requests, 1);
  const refused = await app.call('profile:switch', { id: otherId });
  assert.equal(refused.ok, false);
  assert.equal(refused.code, 'E_PROFILE_BUSY');
  assert.equal(store.load(base).active, 'default');
  await running;
  const allowed = await app.call('profile:switch', { id: otherId });
  assert.equal(allowed.ok, true);
  assert.equal(store.load(base).active, otherId);
});

test('the profile in use cannot be removed, and removing another deletes only its folder', async (t) => {
  const base = sandbox(t);
  const app = await boot(base);
  const made = await app.call('profile:create', { name: 'Old' });
  const oldId = made.profiles.find((p) => p.name === 'Old').id;
  assert.equal((await app.call('profile:remove', { id: 'default' })).code, 'E_PROFILE_ACTIVE');
  assert.equal((await app.call('profile:rename', { id: oldId, name: 'Personal' })).code, 'E_PROFILE_NAME');
  assert.equal((await app.call('profile:remove', { id: oldId })).ok, true);
  assert.equal(fs.existsSync(path.join(base, 'profiles', oldId)), false);
  assert.ok(fs.existsSync(path.join(base, store.FILE)));
});
