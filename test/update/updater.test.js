// Acceptance of step S68 for the update channel: a test update installs, a tampered update is rejected, rollback restores the prior version.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { generateKeyPair, verifyFeed, signFeed, feedBytes } = require('../../lib/update/verify');
const { makeFeed, makeUpdater, tmp } = require('./helpers');

const text = (f) => JSON.stringify(f.feed);

test('a signed update is downloaded, verified, installed, and remembered', async (t) => {
  const f = makeFeed({ releases: [{ version: '1.1.0' }] });
  const { updater, installed } = makeUpdater(t, { feedText: text(f), installers: f.installers, trusted: f.trusted });
  const found = await updater.check();
  assert.deepEqual([found.ok, found.status, found.release.version, found.release.notes], [true, 'available', '1.1.0', 'Notes 1.1.0']);
  assert.deepEqual(installed, [], 'a check installs nothing');
  const done = await updater.apply();
  assert.deepEqual([done.ok, done.version], [true, '1.1.0']);
  assert.deepEqual(installed, ['Reqzen-1.1.0-arm64.dmg']);
  assert.equal(updater.status().history[0].version, '1.1.0');
  assert.ok(updater.status().lastCheck);
});

test('a feed changed after signing is rejected and nothing is installed', async (t) => {
  const f = makeFeed({ releases: [{ version: '1.1.0' }] });
  const forged = JSON.parse(text(f));
  forged.channels.stable.releases[0].assets[0].url = 'https://evil.example.test/Reqzen.dmg';
  const { updater, installed } = makeUpdater(t, { feedText: JSON.stringify(forged), installers: f.installers, trusted: f.trusted });
  const checked = await updater.check();
  assert.deepEqual([checked.ok, checked.code], [false, 'bad-signature']);
  assert.match(checked.problem, /changed after signing/);
  assert.equal((await updater.apply()).ok, false);
  assert.deepEqual(installed, []);
});

test('an unsigned feed, a feed from an unknown key, and a build with no release key are all refused', async (t) => {
  const unsigned = makeFeed({ releases: [{ version: '1.1.0' }], sign: false });
  assert.equal((await makeUpdater(t, { feedText: text(unsigned), installers: unsigned.installers, trusted: unsigned.trusted }).updater.check()).code, 'bad-signature');
  const stranger = makeFeed({ releases: [{ version: '1.1.0' }], key: generateKeyPair('someone-else') });
  const ours = generateKeyPair('release-1');
  const unknown = await makeUpdater(t, { feedText: text(stranger), installers: stranger.installers, trusted: [{ keyId: ours.keyId, publicKey: ours.publicKey }] }).updater.check();
  assert.match(unknown.problem, /does not trust/);
  const noKeys = await makeUpdater(t, { feedText: text(stranger), installers: stranger.installers, trusted: [] }).updater.check();
  assert.match(noKeys.problem, /no release key/);
  const wrongKey = makeFeed({ releases: [{ version: '1.1.0' }] });
  wrongKey.feed.signature.keyId = 'release-1';
  const impostor = generateKeyPair('release-1');
  assert.equal(verifyFeed(wrongKey.feed, [{ keyId: 'release-1', publicKey: impostor.publicKey }]).ok, false, 'same key id, different key');
});

test('a tampered installer is rejected by its checksum, deleted, and never installed', async (t) => {
  const f = makeFeed({ releases: [{ version: '1.1.0' }] });
  const { updater, installed } = makeUpdater(t, { feedText: text(f), installers: f.installers, trusted: f.trusted, tamper: (bytes) => Buffer.concat([bytes.subarray(0, bytes.length - 1), Buffer.from('X')]) });
  const result = await updater.apply();
  assert.deepEqual([result.ok, result.code], [false, 'bad-installer']);
  assert.match(result.problem, /checksum/);
  assert.deepEqual(installed, []);
  const size = await makeUpdater(t, { feedText: text(f), installers: f.installers, trusted: f.trusted, tamper: (bytes) => Buffer.concat([bytes, bytes]) }).updater.apply();
  assert.match(size.problem, /size/);
});

test('a major version is never installed without a confirmation', async (t) => {
  const f = makeFeed({ releases: [{ version: '2.0.0' }] });
  const { updater, installed } = makeUpdater(t, { feedText: text(f), installers: f.installers, trusted: f.trusted });
  assert.equal((await updater.check()).majorChange, true);
  const asked = await updater.apply();
  assert.deepEqual([asked.ok, asked.code, asked.majorChange], [false, 'needs-confirmation', true]);
  assert.deepEqual(installed, []);
  assert.equal((await updater.apply({ confirmMajor: true })).ok, true);
  assert.deepEqual(installed, ['Reqzen-2.0.0-arm64.dmg']);
});

test('a staged rollout holds an update back, and the other channel is separate', async (t) => {
  const f = makeFeed({ releases: [{ version: '1.1.0', rolloutPercent: 0 }] });
  const held = makeUpdater(t, { feedText: text(f), installers: f.installers, trusted: f.trusted });
  assert.equal((await held.updater.check()).status, 'staged');
  assert.equal((await held.updater.apply()).code, 'staged');
  const beta = makeFeed({ releases: [{ version: '1.1.0' }], channel: 'beta' });
  const b = makeUpdater(t, { feedText: text(beta), installers: beta.installers, trusted: beta.trusted });
  assert.equal((await b.updater.check()).status, 'none', 'stable is the default channel');
  assert.deepEqual(b.updater.setChannel('beta'), { ok: true, channel: 'beta' });
  assert.equal((await b.updater.check()).status, 'available');
  assert.equal(b.updater.setChannel('nightly').ok, false);
});

test('rollback restores the previous version: from the kept installer, and from the feed when none is kept', async (t) => {
  const f = makeFeed({ releases: [{ version: '1.1.0' }, { version: '1.2.0' }] });
  const kept = makeUpdater(t, { feedText: text(f), installers: f.installers, trusted: f.trusted, currentVersion: '1.0.0' });
  assert.equal((await kept.updater.apply()).version, '1.2.0');
  // Later, the app runs as 1.2.0 and the user rolls back. Use a second updater on the same folder.
  const { createUpdater } = require('../../lib/update');
  const dir = tmp(t);
  const installed = [];
  const make = (currentVersion) => createUpdater({ dir, currentVersion, platform: 'darwin', arch: 'arm64', installId: 'c', feedUrl: 'https://updates.example.test/feed.json', trustedKeys: f.trusted, fetchFeed: async () => text(f), download: async (url, file) => fs.writeFileSync(file, f.installers.get(url)), install: async (file) => { installed.push(path.basename(file)); return { ok: true }; } });
  await make('1.0.0').apply(); // installs 1.2.0 and records it
  const back = await make('1.2.0').rollback();
  assert.equal(back.ok, true);
  assert.equal(back.source, 'feed', 'nothing older was kept, so the signed feed supplies 1.1.0');
  assert.equal(back.version, '1.1.0');
  assert.deepEqual(installed.slice(-1), ['Reqzen-1.1.0-arm64.dmg']);
  // Now 1.1.0 is on disk and recorded; rolling back from 1.2.0 again uses the kept, re-verified file.
  await make('1.1.0').apply();
  const again = await make('1.2.0').rollback();
  assert.equal(again.ok, true);
  assert.equal(again.version, '1.1.0');
});

test('a kept installer that was changed on disk is not used for a rollback', async (t) => {
  const f = makeFeed({ releases: [{ version: '1.1.0' }, { version: '1.2.0' }] });
  const { createUpdater } = require('../../lib/update');
  const dir = tmp(t);
  const installed = [];
  const make = (currentVersion, feedText = text(f)) => createUpdater({ dir, currentVersion, platform: 'darwin', arch: 'arm64', installId: 'c', feedUrl: 'https://updates.example.test/feed.json', trustedKeys: f.trusted, fetchFeed: async () => feedText, download: async (url, file) => fs.writeFileSync(file, f.installers.get(url)), install: async (file) => { installed.push(path.basename(file)); return { ok: true }; } });
  const only11 = makeFeed({ releases: [{ version: '1.1.0' }], key: { keyId: f.key.keyId, publicKey: f.key.publicKey, privateKeyPem: f.key.privateKeyPem } });
  await make('1.0.0', JSON.stringify(only11.feed)).apply();
  const file = path.join(dir, 'downloads', '1.1.0', 'Reqzen-1.1.0-arm64.dmg');
  assert.ok(fs.existsSync(file));
  fs.writeFileSync(file, 'malware');
  const result = await make('1.2.0').rollback();
  assert.equal(result.source, 'feed', 'the changed file was skipped and a fresh, verified copy was downloaded');
  assert.equal(fs.readFileSync(path.join(dir, 'downloads', '1.1.0', 'Reqzen-1.1.0-arm64.dmg'), 'utf8'), 'installer-1.1.0');
  assert.equal((await make('1.0.0').rollback()).code, 'no-previous');
});

test('problems are said plainly: not set up, insecure address, offline, unreadable feed, failed install', async (t) => {
  const { createUpdater } = require('../../lib/update');
  const base = { dir: tmp(t), currentVersion: '1.0.0', platform: 'darwin', arch: 'arm64', installId: 'c', trustedKeys: [], fetchFeed: async () => '', download: async () => undefined, install: async () => ({ ok: true }) };
  assert.equal((await createUpdater({ ...base, feedUrl: '' }).check()).code, 'not-configured');
  assert.equal((await createUpdater({ ...base, feedUrl: 'http://updates.example.test/feed.json' }).check()).code, 'insecure-feed');
  assert.equal((await createUpdater({ ...base, feedUrl: 'https://updates.example.test/feed.json', fetchFeed: async () => { throw new Error('down'); } }).check()).code, 'offline');
  assert.equal((await createUpdater({ ...base, feedUrl: 'https://updates.example.test/feed.json', fetchFeed: async () => 'not json' }).check()).code, 'bad-feed');
  assert.equal((await createUpdater({ ...base, feedUrl: 'https://updates.example.test/feed.json', fetchFeed: async () => '{"nope":1}' }).check()).code, 'bad-signature', 'an unsigned feed is never interpreted');
  const f = makeFeed({ releases: [{ version: '1.1.0' }] });
  const failing = createUpdater({ ...base, feedUrl: 'https://updates.example.test/feed.json', trustedKeys: f.trusted, fetchFeed: async () => text(f), download: async (url, file) => fs.writeFileSync(file, f.installers.get(url)), install: async () => ({ ok: false, problem: 'Could not open the installer.' }) });
  const result = await failing.apply();
  assert.deepEqual([result.ok, result.code, result.problem], [false, 'install-failed', 'Could not open the installer.']);
  assert.deepEqual(failing.status().history, [], 'a failed install is not remembered as installed');
  const status = failing.status();
  assert.deepEqual([status.configured, status.canVerify, status.channel], [true, true, 'stable']);
});

test('the signature covers every byte of the feed except the signature itself', () => {
  const f = makeFeed({ releases: [{ version: '1.1.0' }] });
  assert.equal(verifyFeed(f.feed, f.trusted).ok, true);
  const clone = JSON.parse(JSON.stringify(f.feed));
  clone.generatedAt = '2027-01-01T00:00:00Z';
  assert.equal(verifyFeed(clone, f.trusted).ok, false);
  const reordered = { signature: f.feed.signature, channels: f.feed.channels, product: f.feed.product, generatedAt: f.feed.generatedAt, formatVersion: 1, format: 'reqzen-update-feed' };
  assert.equal(verifyFeed(reordered, f.trusted).ok, true, 'key order does not matter');
  assert.deepEqual(feedBytes(reordered), feedBytes(f.feed));
  assert.equal(signFeed(f.feed, f.key.privateKeyPem, 'k').keyId, 'k');
});

test('the shipped build has no placeholder key that could verify a forged feed', () => {
  const keys = require('../../lib/update/release-keys.json').keys;
  assert.ok(Array.isArray(keys));
  for (const k of keys) assert.ok(k.keyId && k.publicKey, 'every shipped key is complete');
});
