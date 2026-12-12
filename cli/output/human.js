'use strict';
// Plain-text report for a person at a terminal (step S44). Already redacted by the caller; no colour codes, so logs stay readable.
const dur = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`);
const MARK = { passed: 'PASS', failed: 'FAIL', blocked: 'BLOCKED', skipped: 'SKIP' };

function run(report) {
  const lines = [`Flow: ${report.flow.name}`, `Environment: ${report.environment.name}${report.environment.production ? ' (production)' : ''}`, ''];
  for (const it of report.iterations) {
    if (report.iterations.length > 1) lines.push(`Run ${it.index}${it.values && Object.keys(it.values).length ? ` (${Object.entries(it.values).map(([k, v]) => `${k}=${v}`).join(', ')})` : ''}: ${MARK[it.status] || it.status}`);
    for (const s of it.steps) lines.push(`  ${MARK[s.outcome] || s.outcome}  ${s.id}  ${s.method || ''} ${s.path || s.operationId}${s.status ? `  ${s.status}` : ''}${s.durationMs !== undefined ? `  ${dur(s.durationMs)}` : ''}${s.message ? `  - ${s.message}` : ''}`.replace(/\s+$/, ''));
    if (it.message) lines.push(`  ${it.message}`);
  }
  const t = report.summary;
  lines.push('', `${t.passed} passed, ${t.failed} failed, ${t.blocked} blocked, ${t.skipped} skipped in ${dur(t.durationMs)}.`);
  return lines.join('\n');
}

function scan(report) {
  const lines = [`Scanned ${report.sources.length} folder${report.sources.length === 1 ? '' : 's'}: ${report.operationCount} operations in ${report.services.length} service${report.services.length === 1 ? '' : 's'}.`];
  for (const s of report.sources) lines.push(`  ${s.service || s.source}: ${s.operations} operations${s.frameworks && s.frameworks.length ? ` (${s.frameworks.join(', ')})` : ''}${s.problems && s.problems.length ? `, ${s.problems.length} problem${s.problems.length === 1 ? '' : 's'}` : ''}`);
  for (const p of report.problems) lines.push(`  ! ${p}`);
  if (report.out) lines.push(`Snapshot written to ${report.out}.`);
  return lines.join('\n');
}

function drift(report) {
  const lines = [`Compared ${report.baselineOperations} baseline and ${report.currentOperations} current operations.`];
  const section = (title, rows) => { if (rows.length) { lines.push('', `${title} (${rows.length}):`); for (const r of rows) lines.push(`  ${r}`); } };
  section('Removed', report.removed.map((r) => `${r.method} ${r.path}  [breaking]`));
  section('Changed', report.changed.map((r) => `${r.method} ${r.path}`));
  section('Added', report.added.map((r) => `${r.method} ${r.path}`));
  section('GraphQL schema', report.graphql.map((f) => `${f.severity}: ${f.message}`));
  lines.push('', report.failed ? `Drift found that fails the check (--fail-on ${report.failOn}).` : report.drift ? `Differences found, but none fail the check (--fail-on ${report.failOn}).` : 'No drift.');
  return lines.join('\n');
}

module.exports = { render: (report) => (report.command === 'run' ? run(report) : report.command === 'scan' ? scan(report) : report.command === 'drift' ? drift(report) : JSON.stringify(report, null, 2)) };
