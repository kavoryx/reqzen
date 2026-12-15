const test = require('node:test');
const assert = require('node:assert/strict');
const { parseFeed, compareVersions, chooseRelease, olderRelease, bucketOf, isAllowedUrl, majorOf } = require('../../lib/update/feed');
const { makeFeed } = require('./helpers');

test('versions compare numerically, and a pre-release is older than its release', () => {
  assert.equal(compareVersions('1.10.0', '1.9.0'), 1);
  assert.equal(compareVersions('1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('2.0.0-beta.1', '2.0.0'), -1);
  assert.equal(compareVersions('2.0.0-beta.2', '2.0.0-beta.10'), 1, 'pre-release tags compare as text, by design');
  assert.equal(compareVersions('nonsense', '0.0.1'), -1);
  assert.equal(majorOf('3.1.4'), 3);
});

test('only HTTPS addresses are accepted, plain HTTP to this computer only when allowed, and never with credentials', () => {
  assert.equal(isAllowedUrl('https://updates.example.test/x'), true);
  assert.equal(isAllowedUrl('http://updates.example.test/x'), false);
  assert.equal(isAllowedUrl('http://127.0.0.1:8080/x'), false);
  assert.equal(isAllowedUrl('http://127.0.0.1:8080/x', { allowLoopback: true }), true);
  assert.equal(isAllowedUrl('http://evil.example.test/x', { allowLoopback: true }), false);
  assert.equal(isAllowedUrl('https://user:pw@updates.example.test/x'), false);
  assert.equal(isAllowedUrl('file:///etc/passwd'), false);
  assert.equal(isAllowedUrl(42), false);
});

test('a feed is parsed defensively: junk, wrong format, bad versions and incomplete installers are reported, not thrown', () => {
  assert.equal(parseFeed('not json').ok, false);
  assert.equal(parseFeed(JSON.stringify({ format: 'other' })).ok, false);
  assert.equal(parseFeed(null).ok, false);
  assert.equal(parseFeed('x'.repeat(600 * 1024)).ok, false);
  const { feed } = makeFeed({ releases: [{ version: '1.1.0' }] });
  const broken = JSON.parse(JSON.stringify(feed));
  broken.channels.stable.releases.push({ version: 'banana', assets: [] }, { version: '1.2.0', rolloutPercent: 150, assets: [] }, { version: '1.3.0', assets: [{ platform: 'darwin', arch: 'arm64', url: 'http://insecure.example.test/a.dmg', sha256: 'a'.repeat(64), size: 5 }] });
  const parsed = parseFeed(JSON.stringify(broken));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.problems.length, 3);
  assert.deepEqual(parsed.feed.channels.stable.releases.map((r) => r.version), ['1.1.0', '1.3.0']);
  assert.equal(parsed.feed.channels.stable.releases[1].assets.length, 0, 'the insecure installer entry was dropped');
});

test('a staged rollout reaches the same computers every time, and about the right share of them', () => {
  assert.equal(bucketOf('a', '1.1.0'), bucketOf('a', '1.1.0'));
  let reached = 0;
  for (let i = 0; i < 2000; i += 1) if (bucketOf(`computer-${i}`, '1.1.0') < 25) reached += 1;
  assert.ok(reached > 400 && reached < 600, `${reached} of 2000`);
  const { feed } = makeFeed({ releases: [{ version: '1.1.0', rolloutPercent: 0 }] });
  const parsed = parseFeed(JSON.stringify(feed)).feed;
  assert.equal(chooseRelease({ feed: parsed, channel: 'stable', current: '1.0.0', platform: 'darwin', arch: 'arm64', installId: 'x' }).status, 'staged');
  const full = parseFeed(JSON.stringify(makeFeed({ releases: [{ version: '1.1.0', rolloutPercent: 100 }] }).feed)).feed;
  assert.equal(chooseRelease({ feed: full, channel: 'stable', current: '1.0.0', platform: 'darwin', arch: 'arm64', installId: 'x' }).status, 'available');
});

test('the newest eligible release for this computer wins; a major version is flagged; other platforms and old releases are ignored', () => {
  const { feed } = makeFeed({ releases: [{ version: '1.1.0' }, { version: '1.2.0' }, { version: '2.0.0' }, { version: '1.9.0', platform: 'win32', arch: 'x64' }] });
  const parsed = parseFeed(JSON.stringify(feed)).feed;
  const pick = (current, platform = 'darwin', arch = 'arm64') => chooseRelease({ feed: parsed, channel: 'stable', current, platform, arch, installId: 'x' });
  assert.equal(pick('1.0.0').release.version, '2.0.0');
  assert.equal(pick('1.0.0').majorChange, true);
  assert.equal(pick('1.2.0').majorChange, true);
  assert.equal(pick('2.0.0').status, 'none');
  assert.equal(pick('1.0.0', 'win32', 'x64').release.version, '1.9.0');
  assert.equal(pick('1.0.0', 'linux', 'x64').status, 'no-installer');
  assert.equal(pick('1.1.0').majorChange, true);
  assert.equal(chooseRelease({ feed: parsed, channel: 'beta', current: '1.0.0', platform: 'darwin', arch: 'arm64', installId: 'x' }).status, 'none', 'an empty channel offers nothing');
  assert.equal(olderRelease({ feed: parsed, channel: 'stable', current: '1.2.0', platform: 'darwin', arch: 'arm64' }).release.version, '1.1.0');
  assert.equal(olderRelease({ feed: parsed, channel: 'stable', current: '1.1.0', platform: 'darwin', arch: 'arm64' }), null);
});
