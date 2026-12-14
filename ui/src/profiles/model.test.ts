import test from 'node:test';
import assert from 'node:assert/strict';
import { parseProfiles, showProfileChip, workLine, switchRequest, removeRequest } from './model.ts';

const listed = { ok: true, active: 'default', activeName: 'Personal', sensitive: false, max: 8, work: { requests: 1, scans: 0 }, profiles: [{ id: 'default', name: 'Personal', sensitive: false, created: 0 }, { id: 'p-0123abcd', name: 'Client', sensitive: true, created: 5 }, { id: '', name: 'bad' }] };

test('the list is read, damaged entries are left out, and idle work is not listed', () => {
  const state = parseProfiles(listed)!;
  assert.deepEqual(state.profiles.map((p) => p.name), ['Personal', 'Client']);
  assert.equal(state.profiles[1].sensitive, true);
  assert.deepEqual(state.work, { requests: 1 });
  assert.equal(parseProfiles({ ok: false }), null);
  assert.equal(parseProfiles({ ok: true, profiles: [] }), null);
  assert.equal(parseProfiles(null), null);
});

test('the title bar names the profile only when there is more than one', () => {
  assert.equal(showProfileChip(parseProfiles(listed)), true);
  assert.equal(showProfileChip(parseProfiles({ ...listed, profiles: [listed.profiles[0]] })), false);
  assert.equal(showProfileChip(null), false);
});

test('the texts name the profiles and say what happens', () => {
  assert.equal(workLine({ requests: 1, scans: 1 }), 'a request and a scan still running');
  assert.equal(workLine({}), '');
  const s = switchRequest('Personal', 'Client');
  assert.match(s.what, /Personal.*Client/);
  assert.match(s.consequence, /restarts/);
  assert.equal(s.tone, 'caution');
  const r = removeRequest('Client');
  assert.equal(r.tone, 'destructive');
  assert.match(r.consequence, /cannot be brought back/);
});
