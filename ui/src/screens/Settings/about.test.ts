import test from 'node:test';
import assert from 'node:assert/strict';
import { canRollback, checkMessage, installOffer, updatesSummary, type UpdateStatus } from './aboutModel.ts';

const status = (over: Partial<UpdateStatus> = {}): UpdateStatus => ({ configured: true, canVerify: true, channel: 'stable', lastCheck: '', currentVersion: '0.3.0', history: [], ...over });

test('a check is always explained in a sentence', () => {
  assert.match(checkMessage({ ok: false, problem: 'The update feed could not be reached.' }), /could not be reached/);
  assert.equal(checkMessage({ ok: false }), 'The update check did not work.');
  assert.equal(checkMessage({ ok: true, status: 'available', release: { version: '0.4.0', date: '', notes: '' } }), 'Version 0.4.0 is available.');
  assert.match(checkMessage({ ok: true, status: 'available', majorChange: true, release: { version: '1.0.0', date: '', notes: '' } }), /major update.*confirm/);
  assert.equal(checkMessage({ ok: true, status: 'none', reason: 'You have the latest version.' }), 'You have the latest version.');
});

test('Install is offered only for an available update, and a major one says so and needs a confirmation', () => {
  assert.equal(installOffer(null).show, false);
  assert.equal(installOffer({ ok: true, status: 'staged' }).show, false);
  assert.equal(installOffer({ ok: false }).show, false);
  const minor = installOffer({ ok: true, status: 'available', release: { version: '0.4.0', date: '', notes: '' } });
  assert.deepEqual([minor.show, minor.label, minor.needsConfirm], [true, 'Install 0.4.0', false]);
  const major = installOffer({ ok: true, status: 'available', majorChange: true, release: { version: '1.0.0', date: '', notes: '' } });
  assert.deepEqual([major.show, major.label, major.needsConfirm], [true, 'Install 1.0.0 (major update)', true]);
});

test('the summary says when updates cannot work, and rollback needs a working update channel', () => {
  assert.match(updatesSummary(status({ configured: false })), /not set up/);
  assert.match(updatesSummary(status({ canVerify: false })), /no release key/);
  assert.match(updatesSummary(status()), /only when you ask/);
  assert.match(updatesSummary(status({ lastCheck: '2026-12-01T10:00:00Z' })), /Last checked/);
  assert.equal(updatesSummary(null), 'Loading...');
  assert.equal(canRollback(status()), true);
  assert.equal(canRollback(status({ configured: false })), false);
  assert.equal(canRollback(null), false);
});
