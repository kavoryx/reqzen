const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSecretsStore } = require('../lib/secretsStore');
const tokenTypes = require('../lib/tokenTypes');
const migration = require('../lib/migrations/0002-secrets');

// Fake "encryption": reversible, but the stored bytes do not contain the plain text.
const fakeSafe = (available = true) => ({
  isEncryptionAvailable: () => available,
  encryptString: (text) => Buffer.from([...Buffer.from(text, 'utf8')].map((b) => b ^ 0x5a).reverse()),
  decryptString: (buf) => Buffer.from([...buf].reverse().map((b) => b ^ 0x5a)).toString('utf8'),
});
const FAKE = 'Basic ZmFrZS1jbGllbnQ6ZmFrZS1zZWNyZXQtdmFsdWU=';
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'secrets-'));
const allFiles = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath || e.path, e.name));
const profileHas = (dir, needles) => allFiles(dir).filter((f) => { const text = fs.readFileSync(f).toString('latin1'); return needles.some((n) => text.includes(n)); });
const basicType = (id = 't1') => ({ id, name: 'Service', mode: 'request', url: 'https://example.test/token', method: 'POST', auth: 'basic', basic: FAKE, tokenField: 'access_token' });

test('set, get, delete; values are encrypted on disk', () => {
  const dir = tmp(); const store = createSecretsStore({ file: path.join(dir, 'secrets.json'), safeStorage: fakeSafe() });
  assert.deepEqual(store.set('a:b', 'plain-secret-1'), { persisted: true });
  assert.equal(store.get('a:b'), 'plain-secret-1');
  assert.deepEqual(profileHas(dir, ['plain-secret-1']), []);
  const again = createSecretsStore({ file: path.join(dir, 'secrets.json'), safeStorage: fakeSafe() });
  assert.equal(again.get('a:b'), 'plain-secret-1');
  again.delete('a:b');
  assert.equal(again.get('a:b'), '');
  assert.throws(() => again.set('bad ref!', 'x'));
});

test('unavailable encryption: memory only, never written, warned once', () => {
  const dir = tmp(); let warnings = 0;
  const store = createSecretsStore({ file: path.join(dir, 'secrets.json'), safeStorage: fakeSafe(false), onUnavailable: () => { warnings += 1; } });
  assert.deepEqual(store.set('a', 'memory-secret-2'), { persisted: false });
  store.set('b', 'memory-secret-3');
  assert.equal(store.get('a'), 'memory-secret-2');
  assert.equal(warnings, 1);
  assert.deepEqual(allFiles(dir), []);
});

test('token types: the file keeps a reference, never the credential; load restores it', () => {
  const dir = tmp(); const file = path.join(dir, 'token-sources.json');
  const secrets = createSecretsStore({ file: path.join(dir, 'secrets.json'), safeStorage: fakeSafe() });
  tokenTypes.save(file, [basicType()], secrets);
  assert.deepEqual(profileHas(dir, [FAKE, 'ZmFrZS1jbGllbnQ6']), []);
  assert.match(fs.readFileSync(file, 'utf8'), /tokenType:t1:basic/);
  const loaded = tokenTypes.load(file, secrets);
  assert.equal(loaded[0].basic, FAKE);
  assert.equal('basicRef' in loaded[0], false);
  tokenTypes.save(file, [], secrets);
  assert.equal(secrets.get('tokenType:t1:basic'), '');
});

test('unavailable store: the credential stays usable this session and is not written', () => {
  const dir = tmp(); const file = path.join(dir, 'token-sources.json');
  const secrets = createSecretsStore({ file: path.join(dir, 'secrets.json'), safeStorage: fakeSafe(false) });
  tokenTypes.save(file, [basicType()], secrets);
  assert.deepEqual(profileHas(dir, [FAKE]), []);
  assert.equal(tokenTypes.load(file, secrets)[0].basic, FAKE);
});

test('without a store the old behaviour is unchanged', () => {
  const dir = tmp(); const file = path.join(dir, 'token-sources.json');
  tokenTypes.save(file, [basicType()]);
  assert.equal(tokenTypes.load(file)[0].basic, FAKE);
});

test('exports contain neither the value nor the reference', () => {
  const dir = tmp(); const file = path.join(dir, 'token-sources.json');
  const secrets = createSecretsStore({ file: path.join(dir, 'secrets.json'), safeStorage: fakeSafe() });
  tokenTypes.save(file, [basicType()], secrets);
  const rows = JSON.stringify(tokenTypes.exportRows(tokenTypes.load(file, secrets), {}, null));
  assert.ok(!rows.includes(FAKE) && !rows.includes('basicRef') && !rows.includes('tokenType:'));
});

test('migration moves plaintext, removes it everywhere, and keeps no leftover backup', () => {
  const dir = tmp(); const file = path.join(dir, 'token-sources.json');
  tokenTypes.save(file, [basicType('t1'), { ...basicType('t2'), name: 'Other' }]);
  assert.equal(migration.plan(file).pending, 2);
  const secrets = createSecretsStore({ file: path.join(dir, 'secrets.json'), safeStorage: fakeSafe() });
  const result = migration.migrateTokenTypes({ file, secrets });
  assert.deepEqual({ status: result.status, moved: result.moved }, { status: 'moved', moved: 2 });
  assert.deepEqual(profileHas(dir, [FAKE, 'ZmFrZS1jbGllbnQ6']), []);
  assert.equal(tokenTypes.load(file, secrets).find((t) => t.id === 't2').basic, FAKE);
  assert.equal(migration.migrateTokenTypes({ file, secrets }).status, 'nothing');
});

test('migration with unavailable encryption changes nothing', () => {
  const dir = tmp(); const file = path.join(dir, 'token-sources.json');
  tokenTypes.save(file, [basicType()]);
  const before = fs.readFileSync(file, 'utf8');
  const result = migration.migrateTokenTypes({ file, secrets: createSecretsStore({ file: path.join(dir, 's.json'), safeStorage: fakeSafe(false) }) });
  assert.equal(result.status, 'unavailable');
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('a failed migration restores the original file', () => {
  const dir = tmp(); const file = path.join(dir, 'token-sources.json');
  tokenTypes.save(file, [basicType()]);
  const before = fs.readFileSync(file, 'utf8');
  const broken = { available: () => true, set() {}, get: () => 'something-else' };
  const result = migration.migrateTokenTypes({ file, secrets: broken });
  assert.equal(result.status, 'failed');
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.deepEqual(allFiles(dir).filter((f) => f.includes('before-secrets')), []);
});
