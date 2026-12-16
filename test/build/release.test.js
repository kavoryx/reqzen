// The release scripts: signing preflight, feed assembly and signing from the command line, SBOM, notarisation checks.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const sign = require('../../build/sign');
const sbom = require('../../build/sbom');
const notarize = require('../../build/notarize');
const { verifyFeed } = require('../../lib/update/verify');
const { parseFeed, chooseRelease } = require('../../lib/update/feed');

const run = (script, args, env = {}) => spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'build', script), ...args], { encoding: 'utf8', env: { ...process.env, ...env } });
const tmp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-rel-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

test('signing preflight names the missing settings and never their values', () => {
  assert.deepEqual(sign.preflight({}, 'win'), ['WIN_CSC_LINK or CSC_LINK', 'WIN_CSC_KEY_PASSWORD or CSC_KEY_PASSWORD']);
  assert.deepEqual(sign.preflight({ WIN_CSC_LINK: 'x', CSC_KEY_PASSWORD: 'y' }, 'win'), []);
  assert.equal(sign.preflight({}, 'mac').length, 5);
  assert.throws(() => sign.preflight({}, 'linux'), /mac or win/);
  const result = run('sign.js', ['preflight', '--platform', 'win'], { WIN_CSC_LINK: '', CSC_LINK: '', WIN_CSC_KEY_PASSWORD: 'FAKE-value-should-not-print' });
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stdout + result.stderr, /should-not-print/);
});

test('installer files are classified by name, and release notes come from the changelog section', () => {
  assert.deepEqual(sign.classifyInstaller('Reqzen-macOS-Apple-Silicon-1.0.0-arm64.dmg'), { platform: 'darwin', arch: 'arm64' });
  assert.deepEqual(sign.classifyInstaller('Reqzen-Windows-1.0.0-x64.exe'), { platform: 'win32', arch: 'x64' });
  assert.equal(sign.classifyInstaller('notes.txt'), null);
  assert.equal(sign.classifyInstaller('Reqzen.dmg'), null, 'no architecture, no entry');
  const log = '# Changelog\n\n## 1.1.0\n\n- New thing\n\n## 1.0.0\n\n- Old\n';
  assert.equal(sign.notesFor(log, '1.1.0'), '- New thing');
  assert.equal(sign.notesFor(log, '9.9.9'), '');
});

test('end to end: keygen, make-feed, sign-feed, and the app accepts the result; a changed byte is rejected', (t) => {
  const dir = tmp(t);
  const keys = path.join(dir, 'keys');
  const gen = run('sign.js', ['keygen', '--out', keys, '--key-id', 'release-test']);
  assert.equal(gen.status, 0, gen.stderr);
  const publicEntry = JSON.parse(gen.stdout);
  const pem = fs.readFileSync(path.join(keys, 'release-key.pem'), 'utf8');
  assert.match(pem, /BEGIN PRIVATE KEY/);
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(keys, 'release-key.pem')).mode & 0o077, 0, 'the private key is readable by its owner only');

  const assets = path.join(dir, 'assets', 'macos-arm64');
  fs.mkdirSync(assets, { recursive: true });
  fs.writeFileSync(path.join(assets, 'Reqzen-macOS-Apple-Silicon-0.3.0-arm64.dmg'), 'fake installer bytes');
  fs.writeFileSync(path.join(assets, 'SHA256SUMS.txt'), 'not an installer');
  const made = run('sign.js', ['make-feed', '--assets', path.join(dir, 'assets'), '--channel', 'stable', '--base-url', 'https://updates.example.test/releases', '--rollout', '25']);
  assert.equal(made.status, 0, made.stderr);
  const feedFile = path.join(dir, 'feed.json');
  fs.writeFileSync(feedFile, made.stdout);
  const feed = JSON.parse(made.stdout);
  const asset = feed.channels.stable.releases[0].assets[0];
  assert.deepEqual([asset.platform, asset.arch, asset.size, asset.sha256], ['darwin', 'arm64', 20, crypto.createHash('sha256').update('fake installer bytes').digest('hex')]);
  assert.equal(feed.channels.stable.releases[0].rolloutPercent, 25);
  assert.equal(feed.channels.stable.releases[0].assets.length, 1);

  assert.equal(run('sign.js', ['sign-feed', feedFile, '--key-id', 'release-test'], { REQZEN_FEED_KEY: '' }).status, 1, 'no key variable, no signature');
  const signed = run('sign.js', ['sign-feed', feedFile, '--key-id', 'release-test'], { REQZEN_FEED_KEY: pem });
  assert.equal(signed.status, 0, signed.stderr);
  const trusted = [{ keyId: publicEntry.keyId, publicKey: publicEntry.publicKey }];
  const signedFeed = JSON.parse(fs.readFileSync(feedFile, 'utf8'));
  assert.equal(verifyFeed(signedFeed, trusted).ok, true);
  assert.equal(parseFeed(JSON.stringify(signedFeed)).ok, true);
  const config = require('../../release.config.json');
  const chosen = chooseRelease({ feed: parseFeed(JSON.stringify(signedFeed)).feed, channel: 'stable', current: '0.2.0', platform: 'darwin', arch: 'arm64', installId: 'a' });
  assert.ok(['available', 'staged'].includes(chosen.status), 'a 25 percent rollout is available or staged for one computer');
  assert.equal(chosen.release.version, config.version, 'the version came from release.config.json');
  signedFeed.channels.stable.releases[0].assets[0].sha256 = '0'.repeat(64);
  assert.equal(verifyFeed(signedFeed, trusted).ok, false);

  assert.equal(run('sign.js', ['keygen', '--out', path.join(__dirname, 'inside-repo')]).status, 1, 'a private key is never written inside the repository');
  assert.equal(fs.existsSync(path.join(__dirname, 'inside-repo')), false);
  assert.equal(run('sign.js', ['make-feed', '--assets', dir, '--channel', 'stable', '--base-url', 'http://insecure.example.test']).status, 1);
});

test('a feed keeps earlier releases when merged, newest first', (t) => {
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'Reqzen-0.3.0-x64.exe'), 'bytes');
  const previous = { channels: { stable: { releases: [{ version: '0.2.0', assets: [] }, { version: '0.3.0', assets: [] }] }, beta: { releases: [] } } };
  const feed = sign.makeFeed({ assetsDir: dir, channel: 'stable', baseUrl: 'https://updates.example.test', config: { version: '0.3.0', productName: 'Reqzen' }, changelog: '## 0.3.0\n\n- Hi', previous, now: new Date('2026-12-01T00:00:00Z') });
  assert.deepEqual(feed.channels.stable.releases.map((r) => r.version), ['0.3.0', '0.2.0']);
  assert.equal(feed.channels.stable.releases[0].notes, '- Hi');
  assert.ok(feed.channels.beta);
  assert.equal(feed.generatedAt, '2026-12-01T00:00:00.000Z');
});

test('the SBOM is CycloneDX, lists every package once with a package URL, and is the same twice', () => {
  const lock = { packages: { '': {}, 'node_modules/@scope/pkg': { version: '1.0.0', license: 'MIT', integrity: `sha512-${Buffer.from('abc').toString('base64')}`, dev: true }, 'node_modules/a': { version: '2.0.0', license: 'ISC' }, 'node_modules/x/node_modules/a': { version: '2.0.0', license: 'ISC' } } };
  const bom = sbom.build(lock, { name: 'Reqzen', version: '0.3.0', env: {} });
  assert.deepEqual([bom.bomFormat, bom.specVersion], ['CycloneDX', '1.5']);
  assert.deepEqual(bom.components.map((c) => c.purl), ['pkg:npm/%40scope/pkg@1.0.0', 'pkg:npm/a@2.0.0']);
  assert.deepEqual(bom.components[0].hashes, [{ alg: 'SHA-512', content: Buffer.from('abc').toString('hex') }]);
  assert.equal(bom.components[0].scope, 'excluded');
  assert.equal(bom.metadata.timestamp, undefined, 'no clock, so the output is reproducible');
  assert.equal(JSON.stringify(sbom.build(lock, { env: {} })), JSON.stringify(sbom.build(lock, { env: {} })));
  assert.equal(sbom.build(lock, { env: { SOURCE_DATE_EPOCH: '1700000000' } }).metadata.timestamp, '2023-11-14T22:13:20.000Z');
  assert.equal(sbom.hashOf('md5-abc'), null);
});

test('notarisation is only required when asked, only on macOS, and names what is missing', async () => {
  const ctx = (name) => ({ electronPlatformName: name, appOutDir: '/out', packager: { appInfo: { productFilename: 'Reqzen' } } });
  assert.match((await notarize(ctx('darwin'), { env: {} })).skipped, /not required/);
  assert.match((await notarize(ctx('win32'), { env: { REQZEN_REQUIRE_NOTARIZE: '1' } })).skipped, /not a macOS build/);
  await assert.rejects(notarize(ctx('darwin'), { env: { REQZEN_REQUIRE_NOTARIZE: '1' }, platform: 'win32' }), /must be made on macOS/);
  await assert.rejects(notarize(ctx('darwin'), { env: { REQZEN_REQUIRE_NOTARIZE: '1' }, platform: 'darwin' }), /Notarisation needs these settings/);
  const full = { REQZEN_REQUIRE_NOTARIZE: '1', APPLE_ID: 'a@example.test', APPLE_APP_SPECIFIC_PASSWORD: 'FAKE', APPLE_TEAM_ID: 'FAKE' };
  await assert.rejects(notarize(ctx('darwin'), { env: full, platform: 'darwin', run: () => ({ status: 3, stdout: '', stderr: 'rejected' }) }), /not notarised/);
  const seen = [];
  const accepted = await notarize(ctx('darwin'), { env: full, platform: 'darwin', run: (cmd, args) => { seen.push([cmd, ...args]); return { status: 0, stdout: 'accepted', stderr: '' }; } });
  assert.deepEqual(accepted, { notarised: true });
  assert.deepEqual(seen[0].slice(0, 3), ['spctl', '--assess', '--type']);
  assert.match(seen[0][seen[0].length - 1].replace(/\\/g, '/'), /\/out\/Reqzen\.app$/);
});
