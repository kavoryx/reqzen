// Plan builder for the chat agent (step S35, doc 07 section 7).
//
//   plan({ steps: [{ operationId, purpose, inputs?, environmentId? }], catalog, environmentId, confirm, options }) -> result
//
// result = { ok, problems[], steps[], order[], environmentId, missing[], proposed[], ambiguous[], needsInput[] }
//   steps[i] = { id, operationId, purpose, dependsOn[], inputs: { name: { source, ... } } }
//   input.source is "user" or "default" (value known), "binding" (confirmed, expr to evaluate at run time), "proposed" (expr found but
//   not confirmed yet) or "needs-input" (nothing can fill it, or two sources fit equally well).
//
// One environment per plan. Steps are capped (default 5). Dependencies come from confirmed AND proposed bindings, so the order is
// right whichever the user confirms, and a cycle is rejected with an explanation. The plan is data; it is never run here.
// The digest the user approves is added by the guardian (step S36).

const binder = require('./binder');
const expressions = require('./expressions');

const DEFAULT_MAX_STEPS = 5;
const DEFAULT_MAX_FAN_OUT = 4;
const ENV_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const STEP_ID = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const MAX_PURPOSE = 300;

const problem = (code, message, extra = {}) => ({ code, message, ...extra });

function plan({ steps, catalog, environmentId, confirm = 'none', options = {} } = {}) {
  const maxSteps = Number.isInteger(options.maxSteps) && options.maxSteps > 0 ? options.maxSteps : DEFAULT_MAX_STEPS;
  const maxFanOut = Number.isInteger(options.maxFanOut) && options.maxFanOut > 0 ? options.maxFanOut : DEFAULT_MAX_FAN_OUT;
  const maxValueLength = Number.isInteger(options.maxValueLength) && options.maxValueLength > 0 ? options.maxValueLength : expressions.DEFAULT_MAX_VALUE;
  const problems = [];
  const empty = { ok: false, problems, steps: [], order: [], environmentId: '', missing: [], proposed: [], ambiguous: [], needsInput: [] };

  if (typeof environmentId !== 'string' || !ENV_ID.test(environmentId)) { problems.push(problem('E_PLAN_ENVIRONMENT', 'Choose one environment for this plan.')); return empty; }
  if (!Array.isArray(steps) || steps.length === 0) { problems.push(problem('E_PLAN_EMPTY', 'The plan has no steps.')); return empty; }
  if (steps.length > maxSteps) { problems.push(problem('E_PLAN_TOO_MANY_STEPS', `A plan can have at most ${maxSteps} steps; this one has ${steps.length}. Split it into smaller requests.`)); return empty; }

  const operations = new Map((catalog && Array.isArray(catalog.operations) ? catalog.operations : []).filter((o) => o && typeof o.operationId === 'string').map((o) => [o.operationId, o]));
  const seen = new Set();
  const list = [];
  steps.forEach((raw, index) => {
    const id = raw && raw.id !== undefined ? String(raw.id) : `s${index + 1}`;
    if (!STEP_ID.test(id) || seen.has(id)) { problems.push(problem('E_PLAN_STEP_ID', `Step ${index + 1} has an id that is not valid or is used twice (${id}).`)); return; }
    seen.add(id);
    if (!raw || typeof raw.operationId !== 'string' || !operations.has(raw.operationId)) { problems.push(problem('E_PLAN_UNKNOWN_OPERATION', `Step ${id} uses an API that is not in the catalog (${String(raw && raw.operationId).slice(0, 80)}).`, { stepId: id })); return; }
    if (raw.environmentId !== undefined && raw.environmentId !== environmentId) {
      problems.push(problem('E_PLAN_CROSS_ENVIRONMENT', `Step ${id} is for environment ${String(raw.environmentId).slice(0, 60)}, but this plan runs in ${environmentId}. A plan uses one environment, and values cannot move between environments.`, { stepId: id }));
      return;
    }
    list.push({ id, operationId: raw.operationId, purpose: typeof raw.purpose === 'string' ? raw.purpose.slice(0, MAX_PURPOSE) : '', given: raw.inputs && typeof raw.inputs === 'object' && !Array.isArray(raw.inputs) ? raw.inputs : {} });
  });
  if (problems.length) return { ...empty, problems };

  const proposal = binder.proposeBindings({ steps: list.map((s) => ({ id: s.id, operationId: s.operationId, inputs: s.given })), operations });
  const confirmed = (b) => confirm === 'all' || (Array.isArray(confirm) && confirm.includes(`${b.stepId}.${b.input}`));

  const edges = proposal.bindings.map((b) => ({ from: b.from.stepId, to: b.stepId }));
  const sorted = binder.topoSort(list.map((s) => s.id), edges);
  if (sorted.cycle) return { ...empty, problems: [problem('E_PLAN_CYCLE', sorted.explanation, { cycle: sorted.cycle })] };

  const fanOut = new Map();
  for (const e of edges) fanOut.set(e.from, (fanOut.get(e.from) || new Set()).add(e.to));
  for (const [id, set] of fanOut) if (set.size > maxFanOut) problems.push(problem('E_PLAN_FAN_OUT', `Step ${id} feeds ${set.size} other steps; at most ${maxFanOut} are allowed.`, { stepId: id }));
  if (problems.length) return { ...empty, problems };

  const missing = [];
  const out = list.map((s) => {
    const op = operations.get(s.operationId);
    const inputs = {};
    for (const param of op.params || []) {
      if (Object.prototype.hasOwnProperty.call(s.given, param.name)) {
        try { inputs[param.name] = { source: 'user', value: binder.checkParamValue(param, s.given[param.name], { maxValueLength }) }; }
        catch (error) { if (!(error instanceof expressions.ExpressionError)) throw error; problems.push(problem(error.code, `Step ${s.id}: ${error.message}`, { stepId: s.id, input: param.name })); }
      } else if (param.default !== undefined) inputs[param.name] = { source: 'default', value: param.default };
    }
    for (const b of proposal.bindings.filter((x) => x.stepId === s.id)) {
      const ok = confirmed(b);
      inputs[b.input] = { source: ok ? 'binding' : 'proposed', expr: b.expr, from: b.from, score: b.score, why: b.why, validated: false, confirmed: ok };
      if (!ok) missing.push({ stepId: s.id, field: b.input, reason: 'proposed value not confirmed' });
    }
    for (const a of proposal.ambiguous.filter((x) => x.stepId === s.id)) { inputs[a.input] = { source: 'needs-input', ambiguous: a.candidates }; missing.push({ stepId: s.id, field: a.input, reason: 'more than one earlier step could provide it' }); }
    for (const n of proposal.needsInput.filter((x) => x.stepId === s.id)) { inputs[n.input] = { source: 'needs-input' }; missing.push({ stepId: s.id, field: n.input, reason: 'needs a value from you' }); }
    const dependsOn = [...new Set(proposal.bindings.filter((b) => b.stepId === s.id).map((b) => b.from.stepId))].sort((a, b) => sorted.order.indexOf(a) - sorted.order.indexOf(b));
    return { id: s.id, operationId: s.operationId, purpose: s.purpose, dependsOn, inputs };
  });
  if (problems.length) return { ...empty, problems };

  const byId = new Map(out.map((s) => [s.id, s]));
  return {
    ok: true, problems: [], environmentId,
    steps: sorted.order.map((id) => byId.get(id)),
    order: sorted.order,
    missing,
    proposed: proposal.bindings.map((b) => ({ ...b, confirmed: confirmed(b) })),
    ambiguous: proposal.ambiguous,
    needsInput: proposal.needsInput,
    rejected: proposal.rejected,
  };
}

/** Fills a missing input with a value the user typed (checked against the input's type), returning a new steps list. */
function withUserValue(steps, stepId, input, value, catalog, options = {}) {
  const step = steps.find((s) => s.id === stepId);
  if (!step) throw new Error(`There is no step ${stepId}.`);
  const op = (catalog.operations || []).find((o) => o.operationId === step.operationId);
  const param = (op && op.params || []).find((p) => p.name === input) || { name: input };
  const checked = binder.checkParamValue(param, value, options);
  return steps.map((s) => (s.id === stepId ? { ...s, inputs: { ...s.inputs, [input]: { source: 'user', value: checked } } } : s));
}

module.exports = { DEFAULT_MAX_STEPS, DEFAULT_MAX_FAN_OUT, plan, withUserValue };
