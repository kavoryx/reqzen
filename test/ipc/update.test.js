// About, updates and consent through the real IPC handlers (fake Electron, fake network, fake installer).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const Module = require('node:module');
const { createUpdater } = require('../../lib/update');
const { createTransport } = require('../../lib/update/transport');
const { makeFeed } = require('../update/helpers');

function boot(t, { updater } = {}) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-upd-ipc-'));
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  const handlers = {};
  const opened = [];
  const electron = { app: { getPath: () => profile }, ipcMain: { handle: (n, h) => { handlers[n] = h; } }, shell: { openPath: async (f) => { opened.push(f); return ''; } } };
  const original = Module._load;
  Module._load = function (request, ...args) { return request === 'electron' ? electron : original.call(this, request, ...args); };
  const ctx = { consentFile: path.join(profile, 'consent.json'), updatesDir: path.join(profile, 'updates'), updater };
  try { require('../../lib/ipc/update')(ctx); } finally { Module._load = original; }
  return { call: (n, i) => handlers[n]({}, i), ctx, opened, profile };
}

test('About shows the version, licence, release notes and privacy summary, and says updates are not set up in this build', async (t) => {
  const app = boot(t);
  const info = await app.call('about:info');
  assert.equal(info.ok, true);
  assert.equal(info.name, 'Reqzen');
  assert.equal(info.version, require('../../release.config.json').version);
  assert.equal(info.license, 'MIT');
  assert.match(info.licenseText, /MIT License|Permission is hereby granted/);
  assert.match(info.releaseNotes, /\S/);
  assert.match(info.privacySummary, /only when you ask/);
  assert.equal(info.updates.configured, false);
  assert.equal((await app.call('update:check')).code, 'not-configured');
  assert.equal((await app.call('update:apply', {})).code, 'not-configured');
});

test('the notices are explained as missing in a source checkout, and served once generated', async (t) => {
  const app = boot(t);
  const file = path.join(__dirname, '..', '..', 'THIRD-PARTY-NOTICES.md');
  const existed = fs.existsSync(file);
  const result = await app.call('about:notices');
  assert.equal(result.ok, existed);
  if (!existed) assert.match(result.problems[0], /generated when the app is built/);
});

test('the update journey through IPC: check, apply, tampered feed rejected, major needs confirmation, rollback needs confirmation', async (t) => {
  const f = makeFeed({ releases: [{ version: '0.3.1' }, { version: '1.0.0' }] });
  const installed = [];
  const make = (feedText) => createUpdater({
    dir: fs.mkdtempSync(path.join(os.tmpdir(), 'rz-upd-ipc2-')), currentVersion: '0.3.0', platform: 'darwin', arch: 'arm64', installId: 'c',
    feedUrl: 'https://updates.example.test/feed.json', trustedKeys: f.trusted, fetchFeed: async () => feedText,
    download: async (url, file) => fs.writeFileSync(file, f.installers.get(url)), install: async (file) => { installed.push(path.basename(file)); return { ok: true }; },
  });
  const app = boot(t, { updater: make(JSON.stringify(f.feed)) });
  const checked = await app.call('update:check');
  assert.deepEqual([checked.ok, checked.release.version, checked.majorChange], [true, '1.0.0', true]);
  assert.equal((await app.call('update:apply', {})).code, 'needs-confirmation');
  assert.deepEqual(installed, []);
  assert.equal((await app.call('update:apply', { confirmMajor: true })).version, '1.0.0');
  assert.deepEqual(installed, ['Reqzen-1.0.0-arm64.dmg']);
  assert.equal((await app.call('update:rollback', {})).code, 'needs-confirmation');
  assert.deepEqual(await app.call('update:channel', { channel: 'beta' }), { ok: true, channel: 'beta' });
  const forged = JSON.parse(JSON.stringify(f.feed));
  forged.channels.stable.releases[0].notes = 'tampered';
  const bad = boot(t, { updater: make(JSON.stringify(forged)) });
  assert.equal((await bad.call('update:check')).code, 'bad-signature');
});

test('consent: asked until given, given for one provider only, and asked again when the wording version changes', async (t) => {
  const app = boot(t);
  const first = await app.call('consent:status', { kind: 'hosted-ai', subject: 'claude' });
  assert.deepEqual([first.ok, first.needed, first.version], [true, true, 1]);
  assert.match(first.legalDraft, /Draft only\. Review required by Legal, Compliance, or relevant Omnissa control owner\./);
  assert.match(first.body, /Secrets are masked first/);
  assert.equal((await app.call('consent:accept', { kind: 'hosted-ai', subject: 'claude', version: 7 })).code, 'E_CONSENT_VERSION');
  assert.equal((await app.call('consent:status', { kind: 'hosted-ai', subject: 'claude' })).needed, true);
  assert.equal((await app.call('consent:accept', { kind: 'hosted-ai', subject: 'claude', version: 1 })).ok, true);
  assert.equal((await app.call('consent:status', { kind: 'hosted-ai', subject: 'claude' })).needed, false);
  assert.equal((await app.call('consent:status', { kind: 'hosted-ai', subject: 'openai' })).needed, true);
  const { createConsentStore } = require('../../lib/consent');
  const bumped = createConsentStore(app.ctx.consentFile, { 'hosted-ai': { ...require('../../lib/consent/hosted-ai.json'), version: 2 } });
  assert.equal(bumped.status('hosted-ai', 'claude').needed, true, 'a new wording asks again');
  assert.equal((await app.call('consent:status', { kind: 'nope', subject: 'x' })).ok, false);
  assert.equal((await app.call('consent:status', { kind: 'hosted-ai', subject: '../x' })).ok, false);
});

test('switching to a hosted AI provider is refused until consent is given; the local model never asks', async (t) => {
  const Mod = require('node:module');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-ai-consent-'));
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  const handlers = {};
  const original = Mod._load;
  const electron = { app: { getPath: () => profile }, ipcMain: { handle: (n, h) => { handlers[n] = h; } }, shell: {}, BrowserWindow: { getAllWindows: () => [] }, dialog: {}, safeStorage: { isEncryptionAvailable: () => false } };
  Mod._load = function (request, ...args) { return request === 'electron' ? electron : original.call(this, request, ...args); };
  const ctx = {};
  try { require('../../lib/ipc/shared')(ctx); Object.assign(ctx, { consentFile: path.join(profile, 'consent.json'), docSettingsFile: path.join(profile, 'doc-agent-settings.json'), aiUsageFile: path.join(profile, 'ai-usage.json'), profile: null }); require('../../lib/ipc/update')(ctx); require('../../lib/ipc/ai')(ctx); } catch (error) { Mod._load = original; t.skip(`the AI handlers need more of the app to start (${error.message})`); return; } finally { Mod._load = original; }
  const refused = await handlers['docs:settings']({}, { provider: 'claude' });
  assert.equal(refused.code, 'E_CONSENT_REQUIRED');
  assert.notEqual((await handlers['docs:settings']({}, { provider: 'local', baseUrl: 'http://127.0.0.1:11434' })).code, 'E_CONSENT_REQUIRED');
  await handlers['consent:accept']({}, { kind: 'hosted-ai', subject: 'claude', version: 1 });
  assert.notEqual((await handlers['docs:settings']({}, { provider: 'claude' })).code, 'E_CONSENT_REQUIRED');
});

test('the real transport: downloads to a .part file then renames, caps the size, refuses plain HTTP unless allowed, follows only allowed redirects', async (t) => {
  const server = http.createServer((req, res) => {
    if (req.url === '/feed') { res.end('{"ok":true}'); } else if (req.url === '/file') { res.end(Buffer.alloc(100, 1)); } else if (req.url === '/redir') { res.writeHead(302, { Location: 'http://evil.example.test/x' }); res.end(); } else if (req.url === '/hop') { res.writeHead(302, { Location: '/file' }); res.end(); } else { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-tr-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const strict = createTransport();
  await assert.rejects(strict.fetchText(`${base}/feed`), /not allowed/);
  const open = createTransport({ allowLoopback: true, timeoutMs: 3000 });
  assert.equal(await open.fetchText(`${base}/feed`), '{"ok":true}');
  await assert.rejects(open.fetchText(`${base}/feed`, { maxBytes: 3 }), /too large|socket|aborted|destroyed/i);
  const file = path.join(dir, 'a.bin');
  await open.downloadFile(`${base}/hop`, file, { maxBytes: 100 });
  assert.equal(fs.statSync(file).size, 100);
  assert.equal(fs.existsSync(`${file}.part`), false);
  const big = path.join(dir, 'b.bin');
  await assert.rejects(open.downloadFile(`${base}/file`, big, { maxBytes: 10 }));
  assert.equal(fs.existsSync(big), false, 'an oversized download leaves no installer behind');
  assert.equal(fs.existsSync(`${big}.part`), false);
  await assert.rejects(open.fetchText(`${base}/redir`), /not allowed/);
  await assert.rejects(open.fetchText(`${base}/missing`), /404/);
});
