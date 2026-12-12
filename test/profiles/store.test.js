const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const store = require('../../lib/profiles/store');
const { createActivity } = require('../../lib/profiles/activity');
const policy = require('../../lib/profiles/policy');

const temp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-profiles-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const code = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };

test('a fresh data folder has one profile, Personal, that uses the folder itself', (t) => {
  const base = temp(t);
  const r = store.load(base);
  assert.equal(r.active, 'default');
  assert.deepEqual(r.profiles.map((p) => [p.id, p.name, p.sensitive]), [['default', 'Personal', false]]);
  assert.equal(store.rootFor(base, 'default'), base);
});

test('a damaged or hostile list falls back to the default and never throws', (t) => {
  const base = temp(t);
  for (const text of ['not json', '[]', '{"profiles":"x"}', '{"profiles":[{"id":"../../etc","name":"x"}],"active":"../../etc"}']) {
    fs.writeFileSync(path.join(base, store.FILE), text);
    const r = store.load(base);
    assert.equal(r.active, 'default');
    assert.deepEqual(r.profiles.map((p) => p.id), ['default']);
  }
});

test('create, rename and mark sensitive keep each profile in its own folder', (t) => {
  const base = temp(t);
  const a = store.create(base, { name: ' Team  A ', sensitive: true });
  assert.match(a.id, /^p-[0-9a-f]{8}$/);
  assert.equal(a.name, 'Team A');
  assert.equal(a.sensitive, true);
  assert.equal(store.rootFor(base, a.id), path.join(base, 'profiles', a.id));
  assert.ok(fs.statSync(store.rootFor(base, a.id)).isDirectory());
  store.rename(base, a.id, 'Client');
  store.setSensitive(base, a.id, false);
  const again = store.load(base).profiles.find((p) => p.id === a.id);
  assert.deepEqual([again.name, again.sensitive], ['Client', false]);
});

test('names are checked: empty, too long, duplicate (any case), and the limit of eight', (t) => {
  const base = temp(t);
  assert.equal(code(() => store.create(base, { name: '   ' })), 'E_PROFILE_NAME');
  assert.equal(code(() => store.create(base, { name: 'x'.repeat(41) })), 'E_PROFILE_NAME');
  assert.equal(code(() => store.create(base, { name: 'personal' })), 'E_PROFILE_NAME');
  for (let i = 0; i < 7; i += 1) store.create(base, { name: `P${i}` });
  assert.equal(code(() => store.create(base, { name: 'one more' })), 'E_PROFILE_LIMIT');
});

test('the first profile and the profile in use cannot be removed; removing deletes only that profile folder', (t) => {
  const base = temp(t);
  const a = store.create(base, { name: 'A' });
  const b = store.create(base, { name: 'B' });
  fs.writeFileSync(path.join(store.rootFor(base, a.id), 'x.json'), '{}');
  fs.writeFileSync(path.join(base, 'keep.json'), '{}');
  assert.equal(code(() => store.remove(base, 'default')), 'E_PROFILE_ACTIVE');
  store.setActive(base, a.id);
  assert.equal(code(() => store.remove(base, a.id)), 'E_PROFILE_ACTIVE');
  store.remove(base, b.id);
  assert.equal(fs.existsSync(store.rootFor(base, b.id)), false);
  assert.ok(fs.existsSync(path.join(store.rootFor(base, a.id), 'x.json')));
  assert.ok(fs.existsSync(path.join(base, 'keep.json')));
  assert.deepEqual(store.load(base).profiles.map((p) => p.name), ['Personal', 'A']);
});

test('an id that is not a profile id never reaches the file system', (t) => {
  const base = temp(t);
  for (const bad of ['..', '../x', 'p-zz', '', null, 'default/../x']) assert.equal(code(() => store.rootFor(base, bad)), 'E_PROFILE_NAME');
  assert.equal(code(() => store.remove(base, '../x')), 'E_PROFILE_NAME');
});

test('the sensitive mark holds hosted AI providers back, and only those', () => {
  const sensitive = { name: 'Client', sensitive: true };
  const open = { name: 'Personal', sensitive: false };
  for (const p of ['claude', 'openai']) {
    assert.equal(policy.effectiveProvider(p, sensitive), 'local');
    assert.match(policy.blockedProviderMessage(p, sensitive), /Client/);
    assert.equal(policy.effectiveProvider(p, open), p);
    assert.equal(policy.blockedProviderMessage(p, open), null);
  }
  assert.equal(policy.effectiveProvider('local', sensitive), 'local');
  assert.equal(policy.blockedProviderMessage('local', sensitive), null);
});

test('activity counts running work and a switch is refused while any runs', async () => {
  const a = createActivity();
  let running = 0;
  a.watch('requests', () => running);
  assert.equal(a.count(), 0);
  assert.equal(policy.switchBlockedMessage(a.snapshot()), null);
  running = 2;
  let release; const gate = new Promise((r) => { release = r; });
  const scan = a.track('scans', () => gate);
  assert.deepEqual(a.snapshot(), { requests: 2, scans: 1 });
  assert.match(policy.switchBlockedMessage(a.snapshot()), /a request and a scan/);
  release(); await scan; running = 0;
  assert.equal(a.count(), 0);
  await assert.rejects(a.track('scans', async () => { throw new Error('boom'); }));
  assert.equal(a.count(), 0);
});

test('large-response temp folders are separate per profile, and the first profile keeps its old name', () => {
  const large = require('../../lib/largeResponse');
  try {
    large.setScope('default');
    const first = large.responseDir();
    large.setScope('p-0123abcd');
    const other = large.responseDir();
    assert.notEqual(first, other);
    assert.ok(other.endsWith('-p-0123abcd'));
    assert.ok(!first.includes('p-0123abcd'));
    large.setScope('../x');
    assert.equal(large.responseDir(), first);
  } finally { large.setScope('default'); }
});

test('only the data folder is used for stored data: no other place is read from the operating system', () => {
  const root = path.join(__dirname, '..', '..');
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.name.endsWith('.js')) continue;
      const text = fs.readFileSync(full, 'utf8');
      for (const m of text.matchAll(/getPath\(\s*'([a-zA-Z]+)'/g)) {
        const rel = path.relative(root, full);
        const ok = m[1] === 'userData' || (m[1] === 'appData' && rel === 'main.js');
        if (!ok) offenders.push(`${rel}: getPath('${m[1]}')`);
      }
    }
  };
  walk(path.join(root, 'lib'));
  const main = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
  for (const m of main.matchAll(/getPath\(\s*'([a-zA-Z]+)'/g)) if (!['userData', 'appData'].includes(m[1])) offenders.push(`main.js: getPath('${m[1]}')`);
  assert.deepEqual(offenders, []);
});
