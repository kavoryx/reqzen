import test from 'node:test';
import assert from 'node:assert/strict';
import { buildEntries, entryForCode, searchHelp } from './search.ts';
import { registry } from '../settings/registry.ts';

const content = {
  guides: [{ id: 'tls', title: 'Certificates and secure connections', body: 'Import the company authority in Settings.' }, { id: 'scan', title: 'Scanning projects', body: 'A scan reads source files.' }],
  errors: [{ code: 'E_TLS_EXPIRED', title: 'The server certificate has expired', cause: 'The certificate is past its end date.', remediation: 'Ask the owner to renew it.', helpId: 'tls' },
    { code: 'E_SCAN_TIMEOUT', title: 'The scan took too long', cause: 'It ran past its time limit.', remediation: 'Scan fewer folders.', helpId: 'scan' }],
  settings: registry,
};
const entries = buildEntries(content);

test('every setting, guide and error is in the index', () => {
  assert.equal(entries.length, content.guides.length + content.errors.length + registry.length);
  for (const s of registry) assert.ok(s.label.length > 0 && s.description.length > 0, `${s.id} needs help text`);
});

test('words must all match; title matches rank above body matches; prefixes work', () => {
  assert.equal(searchHelp(entries, 'certificate expired')[0].code, 'E_TLS_EXPIRED');
  assert.equal(searchHelp(entries, 'cert')[0].kind === 'guide' || searchHelp(entries, 'cert')[0].kind === 'error', true);
  assert.deepEqual(searchHelp(entries, 'zzzzqq'), []);
  assert.deepEqual(searchHelp(entries, '   '), []);
  assert.equal(searchHelp(entries, 'scan fewer')[0].code, 'E_SCAN_TIMEOUT');
});

test('an error code typed exactly goes first, and codes can be looked up', () => {
  assert.equal(searchHelp(entries, 'E_SCAN_TIMEOUT')[0].code, 'E_SCAN_TIMEOUT');
  assert.equal(entryForCode(entries, 'E_TLS_EXPIRED')?.helpId, 'tls');
  assert.equal(entryForCode(entries, 'E_NOPE'), undefined);
});

test('settings are found by their keywords', () => {
  const hit = searchHelp(entries, 'backup').find((e) => e.kind === 'setting');
  assert.ok(hit && hit.settingId);
});

test('results are capped', () => {
  assert.ok(searchHelp(entries, 'a', 5).length <= 5);
});
