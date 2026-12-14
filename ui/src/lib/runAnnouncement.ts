/**
 * What a screen reader says when a request finishes. Only the outcome and the timing: never the address, the body,
 * a header or an error message from the server, because those can hold names, tokens or personal data.
 */
export function describeRunResult(result: unknown): string {
  if (!result || typeof result !== 'object') return '';
  const r = result as { status?: unknown; durationMs?: unknown; cancelled?: unknown; ok?: unknown; restored?: unknown };
  if (r.restored === true) return '';
  if (r.cancelled === true) return 'Request cancelled.';
  const ms = typeof r.durationMs === 'number' && Number.isFinite(r.durationMs) && r.durationMs >= 0 ? ` in ${Math.round(r.durationMs)} milliseconds` : '';
  if (typeof r.status === 'number' && r.status >= 100 && r.status <= 599) {
    const kind = r.status < 300 ? 'succeeded' : r.status < 400 ? 'redirected' : r.status < 500 ? 'was refused by the server' : 'failed on the server';
    return `Request ${kind}, status ${r.status}${ms}.`;
  }
  if (r.ok === false) return `Request did not complete${ms}. Details are in the response panel.`;
  return '';
}
