'use strict';

// Data-driven runner (S60). Runs one request once per data row, one row at a time.
// Each row's columns become {{$capture.COLUMN}} values for that environment, so the request can use them.
// Nothing here sends by itself: every row goes through the same guarded send as a single request,
// so the environment rules, confirmations and policy checks apply to every row.

const crypto = require('node:crypto');

const DEFAULT_CAP = 1000;
const MAX_KEPT_RESULTS = 5000;
const BODY_PREVIEW = 300;

function summarise(index, row, result, started) {
  const problems = Array.isArray(result && result.problems) ? result.problems.map(String).slice(0, 3) : [];
  const status = result && typeof result.status === 'number' ? result.status : null;
  const assertions = Array.isArray(result && result.script && result.script.post && result.script.post.assertions) ? result.script.post.assertions : [];
  const failedAssertions = assertions.filter((a) => a && a.ok === false).length;
  const cancelled = Boolean(result && result.cancelled);
  const ok = Boolean(result) && result.ok !== false && !problems.length && status !== null && status < 400 && failedAssertions === 0;
  return {
    index,
    values: row,
    ok,
    cancelled,
    status,
    durationMs: Number.isFinite(result && result.durationMs) ? result.durationMs : Date.now() - started,
    problems,
    assertions: { total: assertions.length, failed: failedAssertions },
    retries: Array.isArray(result && result.retries) ? result.retries.length : 0,
    skipped: Boolean(result && result.script && ((result.script.pre && result.script.pre.skipped) || (result.script.post && result.script.post.skipped))),
    ...(!ok && result && typeof result.body === 'string' ? { bodyPreview: result.body.slice(0, BODY_PREVIEW) } : {}),
  };
}

/**
 * options: { executeRun(run, internal), captures (put/clearRun), cancelRun(runId) }
 * Only one job runs at a time.
 */
function createRunner({ executeRun, captures, cancelRun = () => {}, now = () => Date.now() }) {
  let job = null;

  const publicJob = (j) => j && ({
    id: j.id, status: j.status, total: j.total, completed: j.results.length, passed: j.results.filter((r) => r.ok).length,
    failed: j.results.filter((r) => !r.ok && !r.cancelled).length, stopOnFailure: j.stopOnFailure, startedAt: j.startedAt, finishedAt: j.finishedAt,
    stoppedAt: j.stoppedAt, results: j.results.slice(0, MAX_KEPT_RESULTS),
  });

  async function loop(j) {
    for (let i = 0; i < j.rows.length; i += 1) {
      if (j.cancelled) { j.status = 'cancelled'; break; }
      const row = j.rows[i];
      const started = now();
      let result;
      try {
        captures.put(Object.entries(row).map(([name, value]) => ({
          name, value: String(value), scope: 'run', secret: false, sourceEnvironmentId: j.run.environmentId || '', capturedAt: new Date(now()).toISOString(),
        })));
        const runId = `${j.id}-${i}`;
        j.currentRunId = runId;
        result = await executeRun({ ...j.run, runId }, { noHistory: true });
      } catch (error) {
        result = { ok: false, problems: [String(error && error.message ? error.message : error).slice(0, 200)], status: null };
      }
      j.currentRunId = '';
      const summary = summarise(i + 1, row, result, started);
      j.results.push(summary);
      if (j.cancelled) { j.status = 'cancelled'; break; }
      if (!summary.ok && j.stopOnFailure) { j.status = 'stopped'; j.stoppedAt = i + 1; break; }
    }
    if (j.status === 'running') j.status = 'done';
    j.finishedAt = now();
    captures.clearRun();
  }

  return {
    /** `run` is the request as the window would send it; `rows` come from csv.parseRows. */
    start({ run, rows, stopOnFailure = true }) {
      if (job && job.status === 'running') return { ok: false, problems: ['A run is already in progress. Cancel it or wait for it to finish.'] };
      if (!run || typeof run !== 'object') return { ok: false, problems: ['There is no request to run.'] };
      if (!Array.isArray(rows) || !rows.length) return { ok: false, problems: ['There are no data rows to run.'] };
      if (rows.length > MAX_KEPT_RESULTS) return { ok: false, problems: [`A run can have at most ${MAX_KEPT_RESULTS} rows.`] };
      job = { id: `data-${crypto.randomBytes(5).toString('hex')}`, status: 'running', total: rows.length, rows, run, stopOnFailure: stopOnFailure !== false, results: [], startedAt: now(), finishedAt: 0, stoppedAt: 0, cancelled: false, currentRunId: '' };
      job.done = loop(job);
      return { ok: true, id: job.id, total: job.total };
    },
    status(id) { return job && (!id || job.id === id) ? publicJob(job) : null; },
    cancel(id) {
      if (!job || job.status !== 'running' || (id && job.id !== id)) return { ok: false };
      job.cancelled = true;
      if (job.currentRunId) cancelRun(job.currentRunId);
      return { ok: true };
    },
    /** Resolves when the current job has finished (tests). */
    settled() { return job ? job.done : Promise.resolve(); },
    DEFAULT_CAP,
  };
}

module.exports = { createRunner, summarise, DEFAULT_CAP, MAX_KEPT_RESULTS };
