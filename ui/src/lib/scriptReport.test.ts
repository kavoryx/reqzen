import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readScriptReport, summariseReport } from './scriptReport.ts';

test('only a well-formed report is read, and loose values are cleaned', () => {
  assert.equal(readScriptReport(null), null);
  assert.equal(readScriptReport({ ok: 'yes' }), null);
  const r = readScriptReport({ ok: true, logs: ['a', 5], assertions: [{ ok: true, message: 'x' }, { ok: 1 }], sends: 2, durationMs: 12.4 });
  assert.deepEqual(r?.logs, ['a']);
  assert.deepEqual(r?.assertions, [{ ok: true, message: 'x' }, { ok: false, message: '' }]);
});

test('the summary line says how many checks passed, or why the script failed', () => {
  assert.equal(summariseReport({ ok: true, logs: [], assertions: [{ ok: true, message: '' }, { ok: false, message: '' }], sends: 0, durationMs: 1 }), '1 of 2 checks passed.');
  assert.equal(summariseReport({ ok: true, logs: [], assertions: [], sends: 0, durationMs: 12.4 }), 'The script ran in 12 ms.');
  assert.equal(summariseReport({ ok: false, error: 'boom', logs: [], assertions: [], sends: 0, durationMs: 1 }), 'The script failed: boom');
});
