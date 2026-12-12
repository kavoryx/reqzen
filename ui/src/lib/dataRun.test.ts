import test from 'node:test';
import assert from 'node:assert/strict';
import { jobSummary, readJob, readParsed, rowOutcome } from './dataRun.ts';

test('a parse result is read safely, and problems are passed on', () => {
  const ok = readParsed({ ok: true, dataId: 'rows-1', columns: ['id'], total: 12, used: 10, truncated: true, preview: [{ id: 1 }] });
  assert.equal(ok.ok, true);
  if (ok.ok) { assert.equal(ok.data.truncated, true); assert.deepEqual(ok.data.preview, [{ id: '1' }]); }
  assert.deepEqual(readParsed({ ok: false, problems: ['Bad.'] }), { ok: false, problems: ['Bad.'] });
  assert.deepEqual(readParsed(null), { ok: false, problems: [] });
});
test('a job is read with defaults for anything missing, and no job gives null', () => {
  assert.equal(readJob({ job: null }), null);
  const job = readJob({ job: { id: 'data-1', status: 'weird', total: 2, results: [{ index: 1, ok: true, status: 200 }, { index: 2 }] } });
  assert.equal(job?.status, 'done');
  assert.equal(job?.results.length, 2);
  assert.equal(job?.results[1].ok, false);
});
test('the summary says plainly what happened', () => {
  const base = { id: 'j', total: 5, completed: 2, passed: 1, failed: 1, stoppedAt: 2, results: [] };
  assert.match(jobSummary({ ...base, status: 'running' }), /Running: 2 of 5 rows sent/);
  assert.match(jobSummary({ ...base, status: 'stopped' }), /Stopped at row 2 .* 3 not sent/);
  assert.match(jobSummary({ ...base, status: 'cancelled' }), /Cancelled after 2 of 5 rows/);
  assert.match(jobSummary({ ...base, status: 'done', completed: 5, passed: 4, failed: 1 }), /Finished: 4 passed, 1 failed out of 5/);
});
test('a row outcome prefers the first problem, then failed checks, then the status', () => {
  const row = { index: 1, values: {}, ok: false, cancelled: false, status: 500, durationMs: 1, problems: [], retries: 0, skipped: false, assertions: { total: 0, failed: 0 } };
  assert.equal(rowOutcome(row), 'HTTP 500');
  assert.equal(rowOutcome({ ...row, assertions: { total: 2, failed: 2 } }), '2 checks failed');
  assert.equal(rowOutcome({ ...row, problems: ['Blocked.'] }), 'Blocked.');
  assert.equal(rowOutcome({ ...row, ok: true }), 'Passed');
});
