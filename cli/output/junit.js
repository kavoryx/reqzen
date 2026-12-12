'use strict';
// JUnit XML (step S44) for CI systems. A step is a test case: a failed response is a <failure>, a policy block is an <error>, and steps
// after the first problem are <skipped>. Values are escaped, control characters removed, and nothing here holds a body or a header.
const esc = (value) => String(value == null ? '' : value).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const secs = (ms) => (Math.max(0, ms || 0) / 1000).toFixed(3);

function caseXml(classname, name, time, outcome, message) {
  const open = `    <testcase classname="${esc(classname)}" name="${esc(name)}" time="${secs(time)}"`;
  if (outcome === 'passed') return `${open}/>`;
  if (outcome === 'skipped') return `${open}>\n      <skipped/>\n    </testcase>`;
  const tag = outcome === 'blocked' ? 'error' : 'failure';
  return `${open}>\n      <${tag} message="${esc(message || outcome)}">${esc(message || outcome)}</${tag}>\n    </testcase>`;
}

function suite(name, cases) {
  const count = (o) => cases.filter((c) => c.outcome === o).length;
  const time = cases.reduce((n, c) => n + (c.time || 0), 0);
  return [`  <testsuite name="${esc(name)}" tests="${cases.length}" failures="${count('failed')}" errors="${count('blocked')}" skipped="${count('skipped')}" time="${secs(time)}">`, ...cases.map((c) => caseXml(name, c.name, c.time, c.outcome, c.message)), '  </testsuite>'].join('\n');
}

function build(report) {
  if (report.command === 'run') {
    return report.iterations.map((it) => suite(report.iterations.length > 1 ? `${report.flow.name} #${it.index}` : report.flow.name, it.steps.length ? it.steps.map((s) => ({ name: `${s.id} ${s.method || ''} ${s.path || s.operationId}`.trim(), time: s.durationMs, outcome: s.outcome, message: s.message })) : [{ name: 'flow', outcome: it.status === 'passed' ? 'passed' : it.status === 'blocked' ? 'blocked' : 'failed', message: it.message }]));
  }
  if (report.command === 'drift') {
    const cases = [...report.removed.map((r) => ({ name: `${r.method} ${r.path}`, outcome: 'failed', message: 'Removed (breaking)' })), ...report.changed.map((r) => ({ name: `${r.method} ${r.path}`, outcome: report.failOn === 'any' ? 'failed' : 'passed', message: 'Changed' })), ...report.graphql.map((f) => ({ name: f.path || 'graphql', outcome: f.severity === 'breaking' || report.failOn === 'any' ? 'failed' : 'passed', message: `${f.severity}: ${f.message}` }))];
    return [suite('drift', cases.length ? cases : [{ name: 'no drift', outcome: 'passed' }])];
  }
  const cases = report.sources.map((s) => ({ name: s.service || s.source, outcome: s.operations > 0 && !(s.problems || []).length ? 'passed' : 'failed', message: s.operations === 0 ? 'No operations found' : `${(s.problems || []).length} problem(s)` }));
  return [suite('scan', cases.length ? cases : [{ name: 'scan', outcome: 'failed', message: 'Nothing was scanned' }])];
}

module.exports = { render: (report) => `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites>\n${build(report).join('\n')}\n</testsuites>\n`, esc };
