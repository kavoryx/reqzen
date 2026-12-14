// Plan executor for the chat agent (step S37, doc 07 section 4).
//
//   execute(plan, approval, deps) -> Promise<{ ok, status, steps[], stoppedAt?, reason? }>
//
//   approval = { digest, confirmations: [stepId], expiresAt (ms since epoch) }   <- built by the UI from the user's Approve click only
//   deps     = { catalog, environment, productionOptIn?, settings?, recentRuns?, now?(), signal?,
//                buildRun(step, operation, values, environment) -> run,   // the same run object the request builder makes
//                runStep(run) -> result,                                   // production: ctx.executeRun, the one guarded send path
//                onStep?(record) }
//
// Execution is deterministic and has no model in it. Before anything is sent it checks, in this order: the plan is allowed by the
// guardian, the approval digest equals the digest of THIS plan (a plan changed after approval is refused), the approval has not
// expired, and every confirmation the guardian asked for is present. Steps then run strictly in plan order, each through runStep
// (never a private HTTP client), with inputs resolved from the real earlier responses. The chain stops at the first step that fails,
// is blocked by policy, cannot resolve an input, or is cancelled. Every step keeps its inputs, request and response so it can be
// opened in the builder. Response text is data: nothing in it is ever evaluated, followed or turned into a step.

const digestModule = require('./digest');
const guardian = require('./guardian');
const binder = require('./binder');

const DEFAULT_TTL_MS = 10 * 60 * 1000;
const MAX_BODY_KEPT = 200000;
const STOP_CLASSES = new Set(['failed', 'policy-blocked', 'network-error']);

const parseBody = (body) => {
  if (body && typeof body === 'object') return body;
  if (typeof body !== 'string') return null;
  try { return JSON.parse(body); } catch { return null; }
};

// A value that came from a response must not be able to change which URL is called: a path parameter cannot carry a separator,
// a traversal, a scheme, a query or control characters.
const UNSAFE_PATH_VALUE = /[\/\\?#%]|\.\.|[\u0000-\u001F\u007F]|^[A-Za-z][A-Za-z0-9+.-]*:/;
function unsafePathValue(op, values) {
  for (const param of (op && op.params) || []) {
    if (param.in !== 'path' || !(param.name in values)) continue;
    if (UNSAFE_PATH_VALUE.test(String(values[param.name]))) return param.name;
  }
  return '';
}

const refuse = (reason, code) => ({ ok: false, status: 'refused', code, reason, steps: [] });

function checkApproval(plan, approval, deps, guarded, now) {
  if (!approval || typeof approval !== 'object') return refuse('There is no approval for this plan.', 'E_NO_APPROVAL');
  const operations = deps.catalog && deps.catalog.operations;
  if (!digestModule.verify(plan, approval.digest, { operations })) return refuse('The plan changed after it was approved, or the approval is not for this plan. Review and approve it again.', 'E_DIGEST');
  if (typeof approval.expiresAt !== 'number' || !Number.isFinite(approval.expiresAt)) return refuse('The approval has no expiry, so it is not valid.', 'E_EXPIRY');
  if (approval.expiresAt <= now) return refuse('The approval has expired. Approve the plan again.', 'E_EXPIRED');
  const given = new Set(Array.isArray(approval.confirmations) ? approval.confirmations : []);
  const missing = guarded.requiredConfirmations.filter((id) => !given.has(id));
  if (missing.length > 0) return refuse(`Step${missing.length === 1 ? '' : 's'} ${missing.join(', ')} still need${missing.length === 1 ? 's' : ''} their own confirmation.`, 'E_CONFIRMATION');
  return null;
}

async function execute(plan, approval, deps = {}) {
  const now = typeof deps.now === 'function' ? deps.now() : Date.now();
  if (typeof deps.runStep !== 'function' || typeof deps.buildRun !== 'function') throw new TypeError('execute needs runStep and buildRun.');
  const guarded = guardian.guard(plan, { catalog: deps.catalog, environment: deps.environment, productionOptIn: deps.productionOptIn === true, settings: deps.settings, recentRuns: deps.recentRuns });
  if (guarded.decision === 'block') return { ...refuse(guarded.reasons.join(' ') || 'The plan is not allowed to run.', 'E_BLOCKED'), reasons: guarded.reasons };
  const bad = checkApproval(plan, approval, deps, guarded, now);
  if (bad) return bad;

  const operations = new Map(deps.catalog.operations.map((o) => [o.operationId, o]));
  const byId = new Map(plan.steps.map((s) => [s.id, s]));
  const order = Array.isArray(plan.order) && plan.order.length === plan.steps.length && plan.order.every((id) => byId.has(id)) ? plan.order : plan.steps.map((s) => s.id);
  const context = { steps: {}, inputs: {} };
  const records = [];
  const stop = (stoppedAt, status, reason, extra = {}) => ({ ok: false, status, stoppedAt, reason, steps: records, ...extra });

  for (const id of order) {
    const step = byId.get(id);
    const op = operations.get(step.operationId);
    if (deps.signal && deps.signal.aborted) return stop(id, 'cancelled', 'The run was cancelled.');
    if (!op) return stop(id, 'blocked', `Step ${id} uses an API that is not in the catalog.`);
    const resolved = binder.resolveStepInputs(step, context, op, deps.bindingOptions);
    if (!resolved.ok) return stop(id, 'needs-input', resolved.message, { input: resolved.input, options: resolved.options });
    const unsafe = unsafePathValue(op, resolved.values);
    if (unsafe) return stop(id, 'blocked', `The value for ${unsafe} cannot be used in a URL path.`);
    const run = deps.buildRun(step, op, resolved.values, deps.environment);
    if (!run || typeof run !== 'object') return stop(id, 'blocked', `Step ${id} could not be built into a request.`);
    const record = { stepId: id, operationId: step.operationId, confirmed: guarded.requiredConfirmations.includes(id), inputs: resolved.values, request: run, response: null, resultClass: null };
    records.push(record);
    let result;
    try { result = await deps.runStep(run); } catch (error) { result = { ok: false, problems: [error instanceof Error ? error.message : 'The request failed.'], resultClass: 'network-error' }; }
    const raw = result && typeof result === 'object' ? result : {};
    const parsed = parseBody(raw.body);
    const bodyText = typeof raw.body === 'string' ? raw.body : raw.body == null ? '' : JSON.stringify(raw.body);
    record.response = { status: typeof raw.status === 'number' ? raw.status : null, headers: raw.headers && typeof raw.headers === 'object' ? raw.headers : {}, body: bodyText.length > MAX_BODY_KEPT ? bodyText.slice(0, MAX_BODY_KEPT) : bodyText, truncated: bodyText.length > MAX_BODY_KEPT, problems: Array.isArray(raw.problems) ? raw.problems : [] };
    record.resultClass = raw.resultClass || (raw.ok === false ? 'network-error' : 'success');
    if (typeof deps.onStep === 'function') { try { deps.onStep({ ...record }); } catch { /* a listener cannot stop the run */ } }
    context.steps[id] = { response: { status: record.response.status, headers: record.response.headers, body: parsed } };
    if (STOP_CLASSES.has(record.resultClass) || raw.ok === false) return stop(id, record.resultClass === 'policy-blocked' ? 'blocked' : 'failed', (raw.resultReasons && raw.resultReasons[0]) || (record.response.problems[0]) || `Step ${id} did not succeed (${record.resultClass}).`);
  }
  return { ok: true, status: 'done', steps: records };
}

module.exports = { execute, DEFAULT_TTL_MS, STOP_CLASSES };
