/** What a script run looks like in the window: a short line per part, never a raw value from the server. */
export interface ScriptRunReport {
  ok: boolean;
  error?: string;
  logs: string[];
  assertions: Array<{ ok: boolean; message: string }>;
  sends: number;
  durationMs: number;
}

export function readScriptReport(value: unknown): ScriptRunReport | null {
  if (!value || typeof value !== 'object') return null;
  const r = value as Partial<ScriptRunReport>;
  if (typeof r.ok !== 'boolean') return null;
  return {
    ok: r.ok,
    error: typeof r.error === 'string' ? r.error : undefined,
    logs: Array.isArray(r.logs) ? r.logs.filter((line): line is string => typeof line === 'string') : [],
    assertions: Array.isArray(r.assertions) ? r.assertions.map((a) => ({ ok: a?.ok === true, message: String(a?.message ?? '') })) : [],
    sends: typeof r.sends === 'number' ? r.sends : 0,
    durationMs: typeof r.durationMs === 'number' ? r.durationMs : 0,
  };
}

/** One line for the top of a run: for example "2 of 3 checks passed". */
export function summariseReport(report: ScriptRunReport): string {
  if (!report.ok) return `The script failed: ${report.error || 'unknown error'}`;
  if (report.assertions.length === 0) return `The script ran in ${Math.round(report.durationMs)} ms.`;
  const passed = report.assertions.filter((a) => a.ok).length;
  return `${passed} of ${report.assertions.length} check${report.assertions.length === 1 ? '' : 's'} passed.`;
}
