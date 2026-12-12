import { arrayOf, record } from '../bridge';

export type ParsedData = { dataId: string; columns: string[]; total: number; used: number; truncated: boolean; preview: Array<Record<string, string>> };
export type RowResult = { index: number; values: Record<string, string>; ok: boolean; cancelled: boolean; status: number | null; durationMs: number; problems: string[]; retries: number; skipped: boolean; assertions: { total: number; failed: number }; bodyPreview?: string };
export type DataJob = { id: string; status: 'running' | 'done' | 'stopped' | 'cancelled'; total: number; completed: number; passed: number; failed: number; stoppedAt: number; results: RowResult[] };

export function readParsed(value: unknown): { ok: true; data: ParsedData } | { ok: false; problems: string[] } {
  const r = record(value);
  if (r.ok !== true) return { ok: false, problems: arrayOf<string>(r.problems).map(String).slice(0, 10) };
  return { ok: true, data: { dataId: String(r.dataId || ''), columns: arrayOf<string>(r.columns).map(String), total: Number(r.total) || 0, used: Number(r.used) || 0, truncated: r.truncated === true, preview: arrayOf(r.preview).map((row) => Object.fromEntries(Object.entries(record(row)).map(([k, v]) => [k, String(v)]))) } };
}

export function readJob(value: unknown): DataJob | null {
  const j = record(record(value).job);
  if (!j.id) return null;
  const status = ['running', 'done', 'stopped', 'cancelled'].includes(String(j.status)) ? (String(j.status) as DataJob['status']) : 'done';
  return {
    id: String(j.id), status, total: Number(j.total) || 0, completed: Number(j.completed) || 0, passed: Number(j.passed) || 0, failed: Number(j.failed) || 0, stoppedAt: Number(j.stoppedAt) || 0,
    results: arrayOf(j.results).map((item) => {
      const row = record(item);
      const assertions = record(row.assertions);
      return {
        index: Number(row.index) || 0, values: Object.fromEntries(Object.entries(record(row.values)).map(([k, v]) => [k, String(v)])), ok: row.ok === true, cancelled: row.cancelled === true,
        status: typeof row.status === 'number' ? row.status : null, durationMs: Number(row.durationMs) || 0, problems: arrayOf<string>(row.problems).map(String), retries: Number(row.retries) || 0,
        skipped: row.skipped === true, assertions: { total: Number(assertions.total) || 0, failed: Number(assertions.failed) || 0 }, ...(typeof row.bodyPreview === 'string' ? { bodyPreview: row.bodyPreview } : {}),
      };
    }),
  };
}

/** One plain sentence about where the run is. */
export function jobSummary(job: DataJob): string {
  const rows = `${job.completed} of ${job.total} row${job.total === 1 ? '' : 's'}`;
  if (job.status === 'running') return `Running: ${rows} sent. ${job.failed} failed.`;
  if (job.status === 'stopped') return `Stopped at row ${job.stoppedAt} because it failed. ${job.passed} passed, ${job.failed} failed, ${job.total - job.completed} not sent.`;
  if (job.status === 'cancelled') return `Cancelled after ${rows}. ${job.passed} passed, ${job.failed} failed.`;
  return `Finished: ${job.passed} passed, ${job.failed} failed out of ${job.total}.`;
}

export function rowOutcome(row: RowResult): string {
  if (row.cancelled) return 'Cancelled';
  if (row.ok) return row.skipped ? 'Passed (script skipped it)' : 'Passed';
  if (row.problems.length) return row.problems[0];
  if (row.assertions.failed) return `${row.assertions.failed} check${row.assertions.failed === 1 ? '' : 's'} failed`;
  return row.status ? `HTTP ${row.status}` : 'Failed';
}
