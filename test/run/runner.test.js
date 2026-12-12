const test = require('node:test');
const assert = require('node:assert/strict');
const { createRunner, summarise } = require('../../lib/run/runner');

function fakeCaptures() {
  const puts = [];
  return { puts, put: (items) => puts.push(items.map((i) => [i.name, i.value, i.scope, i.secret, i.sourceEnvironmentId])), clearRun() { this.cleared = true; } };
}
const rows = [{ id: '1' }, { id: '2' }, { id: '3' }];

test('each row is sent once, in order, one at a time, with its columns available as run values for the environment', async () => {
  const captures = fakeCaptures();
  let active = 0; let peak = 0; const seen = [];
  const runner = createRunner({ captures, executeRun: async (run, internal) => {
    active += 1; peak = Math.max(peak, active);
    seen.push([run.runId, internal.noHistory, captures.puts.length]);
    await new Promise((r) => setImmediate(r));
    active -= 1;
    return { ok: true, status: 200, durationMs: 5 };
  } });
  const started = runner.start({ run: { environmentId: 'stg' }, rows });
  assert.equal(started.ok, true);
  await runner.settled();
  const job = runner.status();
  assert.equal(job.status, 'done');
  assert.equal(peak, 1);
  assert.deepEqual(seen.map((s) => s[2]), [1, 2, 3]);
  assert.equal(seen.every((s) => s[1] === true), true);
  assert.deepEqual(captures.puts[0], [['id', '1', 'run', false, 'stg']]);
  assert.equal(job.passed, 3);
  assert.equal(captures.cleared, true);
});
test('a failing row stops the run when stop-on-failure is on, and later rows are not sent', async () => {
  let n = 0;
  const runner = createRunner({ captures: fakeCaptures(), executeRun: async () => { n += 1; return n === 2 ? { ok: true, status: 500, body: 'boom' } : { ok: true, status: 200 }; } });
  runner.start({ run: {}, rows, stopOnFailure: true });
  await runner.settled();
  const job = runner.status();
  assert.equal(job.status, 'stopped');
  assert.equal(job.stoppedAt, 2);
  assert.equal(n, 2);
  assert.equal(job.results[1].bodyPreview, 'boom');
});
test('without stop-on-failure every row runs and failures are counted', async () => {
  let n = 0;
  const runner = createRunner({ captures: fakeCaptures(), executeRun: async () => { n += 1; return n === 1 ? { ok: false, problems: ['No.'] } : { ok: true, status: 204 }; } });
  runner.start({ run: {}, rows, stopOnFailure: false });
  await runner.settled();
  const job = runner.status();
  assert.equal(job.status, 'done');
  assert.equal(job.failed, 1);
  assert.equal(job.passed, 2);
});
test('failed script assertions and thrown errors fail the row without stopping the app', async () => {
  const bad = summarise(1, {}, { ok: true, status: 200, script: { post: { assertions: [{ ok: true }, { ok: false }] } } }, 0);
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.assertions, { total: 2, failed: 1 });
  const runner = createRunner({ captures: fakeCaptures(), executeRun: async () => { throw new Error('exploded'); } });
  runner.start({ run: {}, rows: [{ a: '1' }], stopOnFailure: false });
  await runner.settled();
  assert.deepEqual(runner.status().results[0].problems, ['exploded']);
});
test('cancel stops after the current row and cancels the request in flight', async () => {
  const cancelled = [];
  let release;
  const runner = createRunner({ captures: fakeCaptures(), cancelRun: (id) => { cancelled.push(id); release({ ok: true, status: 200, cancelled: true }); }, executeRun: () => new Promise((r) => { release = r; }) });
  const { id } = runner.start({ run: {}, rows });
  await new Promise((r) => setImmediate(r));
  assert.equal(runner.cancel(id).ok, true);
  await runner.settled();
  assert.equal(runner.status().status, 'cancelled');
  assert.equal(runner.status().results.length, 1);
  assert.equal(cancelled.length, 1);
  assert.equal(runner.cancel(id).ok, false);
});
test('only one run at a time, and bad input is refused', async () => {
  let release;
  const runner = createRunner({ captures: fakeCaptures(), executeRun: () => new Promise((r) => { release = r; }) });
  assert.equal(runner.start({ run: {}, rows: [] }).ok, false);
  assert.equal(runner.start({ run: null, rows }).ok, false);
  assert.equal(runner.start({ run: {}, rows }).ok, true);
  assert.match(runner.start({ run: {}, rows }).problems[0], /already in progress/);
  runner.cancel();
  release({ ok: true, status: 200 });
  await runner.settled();
});
