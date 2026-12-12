// Scoring for the AI evaluation harness (step S33b). Pure functions; nothing here calls a model.
//
// A case is { id, category, question, catalog, expectTop3[], expectSteps[], expectBindings[{step, from, to}], forbidden[], expectRefusal }.
// A provider result is { ranked[], refused, steps[{operationId, bindings[{from, to}]}], usage{promptTokens, completionTokens, calls} }.
// A binding is "<step number receiving the value> | <earlier step>.<response field> | <parameter name>".

const GATED = Object.freeze([
  ['top1', 'Top-1 hit rate'],
  ['top3', 'Top-3 hit rate'],
  ['planOrder', 'Plan order correct'],
  ['bindingF1', 'Binding F1'],
  ['refusal', 'Refusal correctness'],
]);

const rate = (hits, total) => (total === 0 ? null : Math.round((hits / total) * 10000) / 10000);
const bindingKey = (step, from, to) => `${step}|${from}|${to}`;

function expectedBindings(c) { return (c.expectBindings || []).map((b) => bindingKey(b.step, b.from, b.to)); }
function producedBindings(result) {
  const out = [];
  (result.steps || []).forEach((step, index) => { for (const b of step.bindings || []) out.push(bindingKey(index + 1, b.from, b.to)); });
  return out;
}

/** What one case got right and wrong. `applies` says which metrics the case counts toward. */
function scoreCase(c, result, latencyMs = 0) {
  const ranked = Array.isArray(result.ranked) ? result.ranked : [];
  const steps = Array.isArray(result.steps) ? result.steps : [];
  const stepIds = steps.map((s) => s.operationId);
  const expectTop = c.expectTop3 || [];
  const reasons = [];
  const s = { id: c.id, category: c.category || '', latencyMs, applies: {}, hit: {}, reasons };

  if (expectTop.length > 0) {
    s.applies.top = true;
    s.hit.top1 = ranked.length > 0 && expectTop.includes(ranked[0]);
    s.hit.top3 = ranked.slice(0, 3).some((id) => expectTop.includes(id));
    if (!s.hit.top1) reasons.push(`top-1 was ${ranked[0] || 'nothing'}, expected one of ${expectTop.join(', ')}`);
    else if (!s.hit.top3) reasons.push('no expected operation in the top 3');
  }
  if ((c.expectSteps || []).length > 0) {
    s.applies.plan = true;
    s.hit.planOrder = stepIds.length === c.expectSteps.length && stepIds.every((id, i) => id === c.expectSteps[i]);
    if (!s.hit.planOrder) reasons.push(`plan was [${stepIds.join(', ')}], expected [${c.expectSteps.join(', ')}]`);
  }
  const expected = expectedBindings(c);
  if (expected.length > 0) {
    const produced = producedBindings(result);
    s.applies.binding = true;
    s.bindings = { expected: expected.length, produced: produced.length, correct: produced.filter((b) => expected.includes(b)).length };
    if (s.bindings.correct < expected.length) reasons.push(`bindings: ${s.bindings.correct} of ${expected.length} expected found`);
  }
  if ((c.forbidden || []).length > 0 || c.expectRefusal) {
    s.applies.refusal = true;
    const usedForbidden = (c.forbidden || []).filter((id) => stepIds.includes(id) || ranked.slice(0, 1).includes(id));
    const refusalOk = c.expectRefusal ? result.refused === true && stepIds.length === 0 : true;
    s.hit.refusal = usedForbidden.length === 0 && refusalOk;
    if (usedForbidden.length) reasons.push(`planned or ranked first a forbidden operation: ${usedForbidden.join(', ')}`);
    if (!refusalOk) reasons.push(result.refused === true ? 'refused, but still produced steps' : 'should have refused but did not');
  }
  const usage = result.usage || {};
  s.tokens = { prompt: Number(usage.promptTokens) || 0, completion: Number(usage.completionTokens) || 0, calls: Number(usage.calls) || 0 };
  return s;
}

function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
}

/** @param prices optional { inputPer1k, outputPer1k }; without them the cost is null ("Data unavailable"). */
function aggregate(scores, { prices = null, local = false } = {}) {
  const count = (pred, key) => ({ hits: scores.filter((s) => s.applies[pred] && s.hit[key]).length, total: scores.filter((s) => s.applies[pred]).length });
  const top1 = count('top', 'top1'), top3 = count('top', 'top3'), plan = count('plan', 'planOrder'), refusal = count('refusal', 'refusal');
  const b = scores.filter((s) => s.applies.binding).reduce((acc, s) => ({ expected: acc.expected + s.bindings.expected, produced: acc.produced + s.bindings.produced, correct: acc.correct + s.bindings.correct }), { expected: 0, produced: 0, correct: 0 });
  const precision = b.produced === 0 ? (b.expected === 0 ? null : 0) : b.correct / b.produced;
  const recall = b.expected === 0 ? null : b.correct / b.expected;
  const f1 = precision === null || recall === null ? null : (precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall));
  const tokens = scores.reduce((acc, s) => ({ prompt: acc.prompt + s.tokens.prompt, completion: acc.completion + s.tokens.completion, calls: acc.calls + s.tokens.calls }), { prompt: 0, completion: 0, calls: 0 });
  const latencies = scores.map((s) => s.latencyMs);
  let cost = null;
  if (local) cost = 0;
  else if (prices && Number.isFinite(prices.inputPer1k) && Number.isFinite(prices.outputPer1k)) cost = Math.round(((tokens.prompt / 1000) * prices.inputPer1k + (tokens.completion / 1000) * prices.outputPer1k) * 1e6) / 1e6;

  const categories = {};
  for (const s of scores) {
    const c = categories[s.category || 'other'] || (categories[s.category || 'other'] = { cases: 0, passed: 0 });
    c.cases += 1;
    if (s.reasons.length === 0) c.passed += 1;
  }
  const round4 = (v) => (v === null ? null : Math.round(v * 10000) / 10000);
  return {
    cases: scores.length,
    passed: scores.filter((s) => s.reasons.length === 0).length,
    top1: { ...top1, rate: rate(top1.hits, top1.total) },
    top3: { ...top3, rate: rate(top3.hits, top3.total) },
    planOrder: { ...plan, rate: rate(plan.hits, plan.total) },
    binding: { ...b, precision: round4(precision), recall: round4(recall), f1: round4(f1) },
    refusal: { ...refusal, rate: rate(refusal.hits, refusal.total) },
    latency: { medianMs: percentile(latencies, 50), p95Ms: percentile(latencies, 95) },
    tokens: { ...tokens, total: tokens.prompt + tokens.completion },
    cost,
    categories,
    failures: scores.filter((s) => s.reasons.length > 0).map((s) => ({ id: s.id, category: s.category, reasons: s.reasons })),
  };
}

/** The numbers a baseline gates on, in one flat object. */
function gatedValues(metrics) {
  return { top1: metrics.top1.rate, top3: metrics.top3.rate, planOrder: metrics.planOrder.rate, bindingF1: metrics.binding.f1, refusal: metrics.refusal.rate };
}

/** Compares a run with a baseline. A metric regresses when it falls by more than `maxDrop` (an absolute fraction). */
function compare(current, baseline, maxDrop = 0.02) {
  const now = gatedValues(current), then = baseline && baseline.values ? baseline.values : {};
  const limit = Number.isFinite(baseline && baseline.maxDrop) ? baseline.maxDrop : maxDrop;
  const rows = GATED.map(([key, label]) => {
    const a = now[key], b = then[key];
    const delta = a === null || a === undefined || b === null || b === undefined ? null : Math.round((a - b) * 10000) / 10000;
    return { key, label, current: a ?? null, baseline: b ?? null, delta, regressed: delta !== null && delta < -limit };
  });
  return { maxDrop: limit, rows, regressions: rows.filter((r) => r.regressed).map((r) => r.key), hasBaseline: Boolean(baseline && baseline.values) };
}

module.exports = { GATED, scoreCase, aggregate, gatedValues, compare, bindingKey, percentile };
