const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const catalog = require('../lib/errors/catalog');
const { AppError } = require('../lib/errors/AppError');
const { createFlags, REGISTRY } = require('../lib/flags');
const { createLogger } = require('../lib/diagnostics/logger');
const { buildBundle, previewText, saveBundle } = require('../lib/diagnostics/bundle');
const { createCrashRecorder } = require('../lib/diagnostics/crash');
const aiRedaction = require('../lib/aiRedaction');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'diag-'));
const FAKE_TOKEN = 'fake-diag-token-value-4411';
const readAll = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => fs.readFileSync(path.join(e.parentPath || e.path, e.name), 'utf8')).join('\n');

test('catalogue: every entry has title, cause, remediation and help id', () => {
  for (const [code, e] of Object.entries(catalog)) {
    assert.match(code, /^E_[A-Z_]+$/);
    for (const k of ['title', 'cause', 'remediation', 'helpId']) assert.ok(typeof e[k] === 'string' && e[k].length >= 3, `${code}.${k}`);
  }
});

test('catalogue coverage: every code used in lib exists, unknown codes are rejected', () => {
  const used = new Set();
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else if (e.name.endsWith('.js')) for (const m of fs.readFileSync(p, 'utf8').matchAll(/new AppError\('([A-Z_]+)'/g)) used.add(m[1]);
  });
  walk(path.join(__dirname, '../lib'));
  assert.ok(used.size >= 7);
  for (const code of used) assert.ok(code in catalog, code);
  assert.throws(() => new AppError('E_NOT_REAL'));
});

test('AppError keeps the old wording, exposes details and cause', () => {
  const cause = new Error('inner');
  const e = new AppError('E_FILE_TOO_LARGE', { message: 'The selected file is larger than 8 MB.', cause, context: { size: 9 } });
  assert.equal(e.message, 'The selected file is larger than 8 MB.');
  assert.equal(e.code, 'E_FILE_TOO_LARGE');
  assert.equal(e.cause, cause);
  assert.equal(e.details.helpId, 'request-body');
  assert.equal(new AppError('E_NETWORK').message, catalog.E_NETWORK.title);
  assert.ok(e instanceof Error);
});

test('flags: defaults per build, overrides, unknown flags off', () => {
  // chat became on-by-default in release builds when step S39 passed; the others stay off until their own gate.
  for (const id of Object.keys(REGISTRY)) {
    assert.equal(createFlags({ build: 'release' }).isEnabled(id), id === 'chat', `${id} release`);
    // mcp adds a button to every header, so it is off in development too until its gate; tests and developers switch it on with REQZEN_FLAGS.
    assert.equal(createFlags({ build: 'dev' }).isEnabled(id), !['mcp', 'readiness', 'rulepacks', 'settingswindow'].includes(id), `${id} dev`);
  }
  const f = createFlags({ build: 'release', overrides: { chat: false, plugins: true, bogus: true, mcp: 'yes' } });
  assert.equal(f.isEnabled('chat'), false, 'an override can still turn chat off');
  assert.equal(f.isEnabled('plugins'), true);
  assert.equal(f.isEnabled('mcp'), false);
  assert.equal(f.isEnabled('bogus'), false);
  assert.deepEqual(f.overrides(), { chat: false, plugins: true });
  f.set('chat', true);
  assert.equal(f.isEnabled('chat'), true);
  assert.throws(() => f.set('bogus', true));
  assert.equal(f.list().length, Object.keys(REGISTRY).length);
});

test('logger: redacts, rotates at the size limit, keeps at most N files', () => {
  const dir = tmp();
  aiRedaction.registerSecret(FAKE_TOKEN, 1);
  const log = createLogger({ dir, maxFiles: 3, maxBytes: 400 });
  log.info('request', { url: 'https://example.test', headers: { Authorization: `Bearer ${FAKE_TOKEN}` }, note: `token=${FAKE_TOKEN}` });
  for (let i = 0; i < 40; i += 1) log.warn(`event ${i}`, { i, secret: FAKE_TOKEN });
  assert.ok(!readAll(dir).includes(FAKE_TOKEN));
  assert.ok(log.files().length <= 3);
  assert.ok(log.tail(5).length === 5);
  assert.ok(JSON.parse(log.tail(1)[0]).event.startsWith('event'));
});

test('bundle: no secrets in the preview or the saved folder; saved only on request', () => {
  const dir = tmp(); const out = path.join(tmp(), 'bundle');
  aiRedaction.registerSecret(FAKE_TOKEN, 1);
  const logger = createLogger({ dir });
  logger.error('failed', { token: FAKE_TOKEN });
  const bundle = buildBundle({ versions: { app: '1.0.0' }, platform: { os: 'test' }, settings: { theme: 'dark', apiKey: FAKE_TOKEN, nested: { password: 'hunter2', note: `Bearer ${FAKE_TOKEN}` } }, logger, events: [{ message: `saw ${FAKE_TOKEN}` }], secrets: () => [FAKE_TOKEN] });
  assert.ok(!previewText(bundle).includes(FAKE_TOKEN) && !previewText(bundle).includes('hunter2'));
  assert.equal(fs.existsSync(out), false, 'nothing is written until the user saves');
  saveBundle(bundle, out);
  assert.ok(!readAll(out).includes(FAKE_TOKEN));
  assert.ok(fs.existsSync(path.join(out, 'info.json')) && fs.existsSync(path.join(out, 'log.txt')));
});

test('crash recorder: off by default, redacted when on, writes only locally', () => {
  const dir = path.join(tmp(), 'crashes');
  const off = createCrashRecorder({ dir });
  assert.equal(off.record(new Error('x')), null);
  assert.equal(fs.existsSync(dir), false);
  const on = createCrashRecorder({ dir, enabled: () => true });
  const file = on.record(Object.assign(new Error(`failed with password=hunter2 and Bearer ${FAKE_TOKEN}`), { code: 'E_NETWORK' }));
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(!text.includes('hunter2') && !text.includes(FAKE_TOKEN));
  const source = fs.readFileSync(path.join(__dirname, '../lib/diagnostics/crash.js'), 'utf8');
  assert.doesNotMatch(source.replace(/\/\/.*$/gm, ''), /require\('(https?|net|tls|dns|http2)'\)|fetch\(|XMLHttpRequest/);
});
