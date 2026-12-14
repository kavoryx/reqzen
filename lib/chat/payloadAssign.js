// Assigns JSON payloads the user pasted to the plan's steps (step S35, doc 07 section 7): by overlap between the payload's keys and the
// names of each operation's inputs, with a check that the values have a compatible type. A payload that fits two steps about equally well
// is reported as ambiguous so the user is asked; nothing is assigned on a guess. Each step takes at most one payload.

const THRESHOLD = 0.3;
const MARGIN = 0.1;
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

function typeFits(param, value) {
  const t = String(param.type || '').toLowerCase();
  if (!t) return true;
  if (['integer', 'int', 'long'].includes(t)) return Number.isInteger(value) || (typeof value === 'string' && /^-?\d+$/.test(value));
  if (['number', 'float', 'double'].includes(t)) return typeof value === 'number' || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value)));
  if (t === 'boolean') return typeof value === 'boolean';
  if (t === 'string') return typeof value === 'string';
  return true;
}

function scorePayload(payload, op) {
  const keys = Object.keys(payload).map((k) => ({ key: k, norm: norm(k) }));
  const params = (op.params || []).map((p) => ({ param: p, norm: norm(p.name) }));
  if (keys.length === 0 || params.length === 0) return { score: 0, matched: [] };
  const matched = keys.filter((k) => params.some((p) => p.norm === k.norm && typeFits(p.param, payload[k.key])));
  const union = new Set([...keys.map((k) => k.norm), ...params.map((p) => p.norm)]).size;
  return { score: matched.length / union, matched: matched.map((k) => k.key) };
}

/**
 * payloads: [object], steps: [{ id, operationId }], operations: Map(operationId -> operation).
 * Returns { assignments: [{ payloadIndex, stepId, score, matched[] }], ambiguous: [{ payloadIndex, candidates: [{ stepId, score }] }], unassigned: [payloadIndex] }.
 */
function assignPayloads({ payloads, steps, operations }) {
  const result = { assignments: [], ambiguous: [], unassigned: [] };
  const taken = new Set();
  (Array.isArray(payloads) ? payloads : []).forEach((payload, payloadIndex) => {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) { result.unassigned.push(payloadIndex); return; }
    const scored = steps.filter((s) => operations.has(s.operationId) && !taken.has(s.id))
      .map((s) => ({ stepId: s.id, ...scorePayload(payload, operations.get(s.operationId)) }))
      .filter((c) => c.score >= THRESHOLD)
      .sort((a, b) => b.score - a.score || a.stepId.localeCompare(b.stepId));
    if (scored.length === 0) { result.unassigned.push(payloadIndex); return; }
    // One shared key is not enough to tell steps apart, so with more than one candidate the user is asked.
    const weak = scored.length > 1 && scored[0].matched.length < 2;
    if (scored[1] && (weak || scored[0].score - scored[1].score < MARGIN)) { result.ambiguous.push({ payloadIndex, candidates: scored.filter((c) => weak || scored[0].score - c.score < MARGIN).map(({ stepId, score }) => ({ stepId, score: Math.round(score * 10000) / 10000 })) }); return; }
    taken.add(scored[0].stepId);
    result.assignments.push({ payloadIndex, stepId: scored[0].stepId, score: Math.round(scored[0].score * 10000) / 10000, matched: scored[0].matched });
  });
  return result;
}

module.exports = { THRESHOLD, MARGIN, assignPayloads, scorePayload };
