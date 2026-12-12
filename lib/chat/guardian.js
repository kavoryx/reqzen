// Guardian for the chat agent (step S36, doc 07 section 4, SEC-N01, N04, N05, N07). Deterministic policy: no model, no network.
//
//   guard(plan, ctx) -> { decision: 'allow' | 'confirm' | 'block', requiresApproval, requiredConfirmations[], digest, perStep[], reasons[] }
//
//   allow    nothing here changes data: the plan-level approval is enough
//   confirm  at least one step changes data (or has a risk): each such step needs its own confirmation and shows a dry-run preview
//   block    the plan cannot be approved as it is; `reasons` says why
//
// Policy matrix:
//   read (GET, HEAD, a GraphQL query)                  plan-level approval only
//   write (POST, PUT, PATCH, a mutation)               per-step confirmation + dry-run preview
//   destructive (DELETE, cancel, refund, void, ...)    per-step confirmation + dry-run preview, marked destructive
//   incomplete contract                                per-step confirmation (the user accepts the risk)
//   production environment                             blocked unless the plan has an explicit production opt-in
//   identity / administration / infrastructure style   a write is blocked unless settings allow it; a read is a warning and is confirmed
//   not complete (a value is missing or not confirmed) blocked: nothing is guessed
//   too many steps / writes, or runs too fast          blocked
//   environment other than the plan's, or not enabled  blocked (the environment lock)
// A plan never runs by itself: even `allow` needs the user's approval of the digest.

const digestModule = require('./digest');

const DEFAULTS = Object.freeze({
  maxSteps: 5,
  maxWrites: 3,
  maxRunsPerMinute: 10,
  allowAdministration: false,
  administrationPatterns: Object.freeze([
    'iam', 'identity', 'identities', 'admin', 'administrator', 'administration', 'role', 'roles', 'permission', 'permissions', 'policy', 'policies',
    'credential', 'credentials', 'secret', 'secrets', 'password', 'passwords', 'apikey', 'apikeys', 'oauth', 'sso', 'tenant', 'tenants', 'rbac', 'acl',
    'provision', 'deprovision', 'terraform', 'kubernetes', 'cluster', 'clusters', 'infrastructure', 'infra',
  ]),
});
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const DESTRUCTIVE_WORDS = ['delete', 'remove', 'cancel', 'refund', 'void', 'purge', 'destroy', 'revoke', 'terminate', 'drop', 'wipe'];
const words = (text) => String(text || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);

function methodOf(op) {
  if (op.protocol === 'graphql') return op.operationType === 'mutation' ? 'POST' : 'GET';
  return String(op.method || '').toUpperCase();
}

function isDestructive(op) {
  if (op.destructive === true) return true;
  if (methodOf(op) === 'DELETE') return true;
  const parts = [...words(op.operationId).slice(-2), ...words(op.field), ...String(op.path || '').split('/').slice(-2).flatMap(words)];
  return methodOf(op) !== 'GET' && parts.some((w) => DESTRUCTIVE_WORDS.includes(w));
}

function isAdministration(op, patterns) {
  const set = new Set(patterns.map((p) => String(p).toLowerCase()));
  const parts = [...words(op.operationId), ...words(op.field), ...String(op.path || '').split('/').flatMap(words), ...words(op.summary)];
  const hit = parts.find((w) => set.has(w));
  return hit || '';
}

/** Merges the caller's settings over the defaults, keeping only values of the right kind. */
function resolveSettings(settings = {}) {
  const positive = (v, d) => (Number.isInteger(v) && v > 0 ? v : d);
  return {
    maxSteps: positive(settings.maxSteps, DEFAULTS.maxSteps),
    maxWrites: positive(settings.maxWrites, DEFAULTS.maxWrites),
    maxRunsPerMinute: positive(settings.maxRunsPerMinute, DEFAULTS.maxRunsPerMinute),
    allowAdministration: settings.allowAdministration === true,
    administrationPatterns: Array.isArray(settings.administrationPatterns) && settings.administrationPatterns.every((p) => typeof p === 'string')
      ? settings.administrationPatterns.slice(0, 200) : [...DEFAULTS.administrationPatterns],
  };
}

/**
 * ctx = {
 *   catalog: { operations },                    the operations the plan's steps refer to
 *   environment: { environmentId, name, production, enabled },
 *   productionOptIn: boolean,                   the user explicitly allowed this plan to run in production
 *   settings: { maxSteps, maxWrites, maxRunsPerMinute, allowAdministration, administrationPatterns },
 *   recentRuns: number,                         plans run in the last minute
 *   requireEnvironmentName: (method) => boolean (optional) whether the environment name must be typed for this method
 * }
 */
function guard(plan, ctx = {}) {
  const settings = resolveSettings(ctx.settings);
  const reasons = [];
  const block = (reason) => { if (!reasons.includes(reason)) reasons.push(reason); };
  const operations = new Map((ctx.catalog && Array.isArray(ctx.catalog.operations) ? ctx.catalog.operations : []).filter(Boolean).map((o) => [o.operationId, o]));
  const environment = ctx.environment && typeof ctx.environment === 'object' ? ctx.environment : null;

  const empty = (extra) => ({ decision: 'block', requiresApproval: false, requiredConfirmations: [], digest: '', perStep: [], reasons, ...extra });
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.steps) || plan.steps.length === 0) { block('There is no plan to run.'); return empty(); }

  // The environment lock: one environment, it exists, it is enabled, and it is the one the plan was made for.
  if (!environment || typeof environment.environmentId !== 'string') block('Choose an environment for this plan.');
  else {
    if (environment.environmentId !== plan.environmentId) block(`This plan was made for environment ${String(plan.environmentId).slice(0, 60)}, not ${environment.environmentId}. Make the plan again.`);
    if (environment.enabled === false) block(`Environment ${environment.name || environment.environmentId} is turned off.`);
    if (environment.production === true && ctx.productionOptIn !== true) block(`${environment.name || 'This environment'} is production. Allow this plan to run in production first.`);
  }

  if (plan.steps.length > settings.maxSteps) block(`The plan has ${plan.steps.length} steps; at most ${settings.maxSteps} are allowed.`);
  if (Array.isArray(plan.missing) && plan.missing.length > 0) block(`${plan.missing.length} input${plan.missing.length === 1 ? ' is' : 's are'} still missing or not confirmed.`);
  if (Number.isInteger(ctx.recentRuns) && ctx.recentRuns >= settings.maxRunsPerMinute) block(`Plans are running too fast (${ctx.recentRuns} in the last minute; the limit is ${settings.maxRunsPerMinute}). Wait a moment.`);

  const perStep = [];
  let writes = 0;
  for (const step of plan.steps) {
    const op = operations.get(step.operationId);
    const entry = { stepId: step.id, operationId: step.operationId, risk: { write: false, destructive: false, production: false, incompleteContract: false, administration: '' }, confirm: false, dryRun: false, typeEnvironmentName: false, blocked: false, reasons: [] };
    perStep.push(entry);
    if (!op) { entry.blocked = true; entry.reasons.push('This API is not in the catalog.'); block(`Step ${step.id} uses an API that is not in the catalog.`); continue; }
    const method = methodOf(op);
    const write = !READ_METHODS.has(method);
    const destructive = write && isDestructive(op);
    const admin = isAdministration(op, settings.administrationPatterns);
    const incomplete = op.incompleteContract === true || op.schemaComplete === false;
    entry.risk = { write, destructive, production: Boolean(environment && environment.production === true), incompleteContract: incomplete, administration: admin };
    if (write) writes += 1;
    if (admin && write && !settings.allowAdministration) {
      entry.blocked = true;
      entry.reasons.push(`Changes identity, access or infrastructure ("${admin}"). Turn on administration calls in settings to allow it.`);
      block(`Step ${step.id} changes identity, access or infrastructure ("${admin}"), which is turned off in settings.`);
    }
    if (write) {
      entry.confirm = true;
      entry.dryRun = true;
      entry.reasons.push(destructive ? 'Destructive: it removes or reverses something.' : 'It changes data.');
    }
    if (admin && !entry.blocked) { entry.confirm = true; entry.reasons.push(write ? 'Identity, access or infrastructure change: confirm the exact request.' : `Reads identity, access or infrastructure data ("${admin}").`); }
    if (incomplete) { entry.confirm = true; entry.reasons.push('The API contract is incomplete, so the request may not be what the API expects.'); }
    if (Array.isArray(op.permissions) && op.permissions.length) entry.reasons.push(`Needs permission ${op.permissions.join(', ')}.`);
    if (write && typeof ctx.requireEnvironmentName === 'function' && ctx.requireEnvironmentName(method) === true) { entry.typeEnvironmentName = true; entry.reasons.push('Type the environment name to confirm.'); }
  }
  if (writes > settings.maxWrites) block(`The plan changes data in ${writes} steps; at most ${settings.maxWrites} are allowed in one plan.`);

  const requiredConfirmations = perStep.filter((s) => s.confirm && !s.blocked).map((s) => s.stepId);
  const blocked = reasons.length > 0 || perStep.some((s) => s.blocked);
  let value = '';
  try { value = digestModule.digest(plan, { operations }); } catch (error) { block(error instanceof Error ? error.message : 'The plan cannot be approved.'); }
  if (blocked || value === '') return { decision: 'block', requiresApproval: false, requiredConfirmations: [], digest: '', perStep, reasons };
  return { decision: requiredConfirmations.length > 0 ? 'confirm' : 'allow', requiresApproval: true, requiredConfirmations, digest: value, perStep, reasons: perStep.flatMap((s) => s.reasons.map((r) => `Step ${s.stepId}: ${r}`)) };
}

module.exports = { DEFAULTS, READ_METHODS, methodOf, isDestructive, isAdministration, resolveSettings, guard };
