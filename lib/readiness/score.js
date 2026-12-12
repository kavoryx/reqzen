// Agent-readiness scoring (step S46). Offline and deterministic: the same catalog always gives the same numbers.
//   scoreOperation(op, context?) -> { id, method, path, serviceName, score 0..100, grade, checks: { name: { score, weight, findings } } }
//   scoreCatalog(operations, { edits? }) -> { overall, grade, services: [{ serviceName, score, grade, count, operations }], worst: [...] }
// An operation's score is the weighted mean of the checks that apply to it. A service's score is the mean of its operations; the catalog's
// is the mean of all operations. `edits` (accepted suggestions) are applied before scoring, never to the stored scan.
const { WEIGHTS, LABELS, FIXABLE, CHECKS, NOT_FOR_GRAPHQL, view, styleOf, staticSegments } = require('./rules');
const { applyEdits } = require('./edits');

const GRADES = [[85, 'Ready'], [60, 'Needs work'], [0, 'Not ready']];
const grade = (score) => GRADES.find(([min]) => score >= min)[1];
const round = (n) => Math.round(n * 10) / 10;

/** What is common to a service: its dominant path style, and whether any of its operations declares authentication. */
function serviceContext(operations) {
  const counts = {};
  let declares = false;
  for (const op of operations) {
    const v = view(op);
    if (v.security !== undefined || v.hasSchemas) declares = true;
    for (const s of staticSegments(v.path).map(styleOf)) if (s !== 'plain' && s !== 'other') counts[s] = (counts[s] || 0) + 1;
  }
  const style = Object.entries(counts).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0];
  return { style: style ? style[0] : '', serviceDeclaresAuth: declares };
}

function scoreOperation(op, context = {}) {
  const v = view(op);
  const checks = {};
  let total = 0;
  let weight = 0;
  for (const name of Object.keys(WEIGHTS)) {
    if (v.graphql && NOT_FOR_GRAPHQL.has(name)) continue;
    const result = CHECKS[name](v, context);
    checks[name] = { label: LABELS[name], weight: WEIGHTS[name], score: result.score === null ? null : round(result.score * 100) / 100, findings: result.findings, fixable: FIXABLE[name] === true };
    if (result.score !== null) { total += WEIGHTS[name] * Math.max(0, Math.min(1, result.score)); weight += WEIGHTS[name]; }
  }
  const score = weight === 0 ? 0 : round((total / weight) * 100);
  return { id: v.id, method: v.method, path: v.path, serviceName: v.serviceName, score, grade: grade(score), checks };
}

function scoreCatalog(operations, { edits = {} } = {}) {
  const ops = (Array.isArray(operations) ? operations : []).filter((o) => o && typeof o === 'object').map((o) => applyEdits(o, edits[o.revisionId || o.operationId]));
  const byService = new Map();
  for (const op of ops) {
    const name = String(op.serviceName || 'Unnamed service');
    if (!byService.has(name)) byService.set(name, []);
    byService.get(name).push(op);
  }
  const services = [];
  const all = [];
  for (const [serviceName, list] of [...byService].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const context = serviceContext(list);
    const scored = list.map((op) => scoreOperation(op, context)).sort((a, b) => a.score - b.score || (a.path < b.path ? -1 : 1));
    const mean = scored.reduce((s, o) => s + o.score, 0) / scored.length;
    services.push({ serviceName, score: round(mean), grade: grade(mean), count: scored.length, operations: scored });
    all.push(...scored);
  }
  const overall = all.length === 0 ? 0 : round(all.reduce((s, o) => s + o.score, 0) / all.length);
  const worst = [...all].sort((a, b) => a.score - b.score || (a.path < b.path ? -1 : 1)).slice(0, 10)
    .map((o) => ({ id: o.id, method: o.method, path: o.path, serviceName: o.serviceName, score: o.score, grade: o.grade,
      topFinding: Object.values(o.checks).flatMap((c) => c.findings)[0] ? Object.values(o.checks).flatMap((c) => c.findings)[0].message : '' }));
  return { overall, grade: grade(overall), operationCount: all.length, services, worst };
}

module.exports = { scoreOperation, scoreCatalog, serviceContext, grade, GRADES };
