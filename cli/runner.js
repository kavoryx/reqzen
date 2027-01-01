'use strict';
// Runs one flow headless (step S44). It reuses the chat agent's own planner, guardian, digest and executor, and sends through
// lib/runCore.js, the same core the desktop app sends with. No second HTTP client and no second set of rules.
//
//   loadCatalog(text) -> { snapshot, operations (raw), chat: { operations } }
//   resolveEnvironment(snapshot, extra[], wanted) -> environment
//   runFlow({ flow, values, catalog, environment, token, allowWrite, allowEnv, transport, now }) -> iteration
//
// An iteration is { status: passed | failed | blocked, steps[], message? }. A configuration problem throws ConfigError.
const crypto = require('node:crypto');
const flows = require('../lib/chat/flows');
const planner = require('../lib/chat/planner');
const guardian = require('../lib/chat/guardian');
const executor = require('../lib/chat/executor');
const runBuilder = require('../lib/chat/runBuilder');
const runCore = require('../lib/runCore');
const { toChatCatalog } = require('../lib/chat/catalogAdapter');
const { parseSnapshot } = require('../lib/snapshotValidation');
const { classifyResult } = require('../lib/resultClassifier');
const policy = require('./policy');
const { ConfigError } = require('./errors');

const SETTINGS = Object.freeze({ maxSteps: 12, maxWrites: 12, maxRunsPerMinute: 100000 });

function loadCatalog(text) {
  const parsed = parseSnapshot(text);
  if (parsed.problem) throw new ConfigError(`The catalog file is not a Reqzen snapshot: ${parsed.problem}`);
  const snapshot = parsed.snapshot;
  const schemas = {};
  for (const svc of snapshot.services || []) if (svc.graphqlSchema) schemas[svc.serviceId || svc.id] = svc.graphqlSchema;
  return { snapshot, operations: snapshot.operations || [], chat: toChatCatalog(snapshot.operations || [], { schemas }) };
}

const slug = (text) => String(text).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'env';

/** Environments from the snapshot plus the --env-file list; picks one by name or id. */
function resolveEnvironment(snapshot, extra, wanted) {
  const fromSnapshot = (snapshot.environments || []).map((e) => ({ environmentId: e.environmentId || e.id, name: e.name, baseUrl: e.baseUrl, production: e.production === true, enabled: e.enabled !== false, ...(e.trustPlainHttp === true ? { trustPlainHttp: true } : {}) }));
  const fromFile = (extra || []).map((e) => ({ environmentId: `file-${slug(e.name)}`, name: String(e.name), baseUrl: String(e.baseUrl || ''), production: e.production === true, enabled: e.enabled !== false, ...(e.trustPlainHttp === true ? { trustPlainHttp: true } : {}) }));
  const all = [...fromSnapshot, ...fromFile].filter((e) => e.environmentId && e.name && e.baseUrl);
  if (!wanted) throw new ConfigError(`Choose an environment with --env. Available: ${all.map((e) => e.name).join(', ') || 'none (add one with --env-file)'}.`);
  const found = all.find((e) => e.name.toLowerCase() === wanted.toLowerCase() || e.environmentId.toLowerCase() === wanted.toLowerCase());
  if (!found) throw new ConfigError(`There is no environment called "${wanted}". Available: ${all.map((e) => e.name).join(', ') || 'none'}.`);
  if (found.enabled === false) throw new ConfigError(`Environment ${found.name} is turned off.`);
  try { const u = new URL(found.baseUrl); if (!['http:', 'https:'].includes(u.protocol)) throw new Error('scheme'); } catch { throw new ConfigError(`Environment ${found.name} has an address that is not a valid http or https URL.`); }
  return found;
}

/** The token for an environment from the process environment: REQZEN_TOKEN_<NAME> first, then REQZEN_TOKEN. Never from the command line. */
function tokenFor(env, environment) {
  const key = `REQZEN_TOKEN_${environment.name.toUpperCase().replace(/[^A-Z0-9]+/g, '_')}`;
  return env[key] || env.REQZEN_TOKEN || '';
}

function headlessRunStep(environment, transport) {
  const view = { environments: [{ ...environment, enabled: true }] };
  return async (run) => {
    const prepared = await runCore.prepareRun(run, { view, confirmRequired: false, resolveFile: async () => { throw new Error('Files cannot be attached from the command line.'); } });
    const verdict = (result, error) => { const v = classifyResult({ protocol: 'rest', status: result.status, headers: result.headers, body: result.body, error }); return { ...result, resultClass: v.class, resultReasons: v.reasons }; };
    if (!prepared.ok) return verdict({ ok: false, problems: prepared.problems, status: null, headers: {}, body: '' }, { kind: 'policy', message: prepared.problems[0] });
    const started = Date.now();
    try {
      const send = runCore.createSender(run, prepared, { environment: { ...environment, enabled: true }, transport, slashFallback: Boolean(run.operation && run.operation.protocol === 'graphql') });
      const res = await send(prepared.serialized.body);
      return verdict(runCore.finishResponse(res, run, { operation: run.operation, effectiveHeaders: prepared.effectiveHeaders, production: prepared.production, started }), null);
    } catch (error) {
      return verdict({ ok: false, problems: [error instanceof Error ? error.message : 'The request failed.'], status: null, headers: {}, body: '' }, { kind: 'network', message: error instanceof Error ? error.message : '' });
    }
  };
}

const pathOf = (url) => { try { const u = new URL(url); return `${u.pathname}${u.search}`; } catch { return ''; } };

// A step can carry its own JSON request body: `"body": { "name": "{{itemName}}" }` (or a string). It is for operations whose body the scanner
// could not describe field by field. {{name}} is replaced by a flow parameter, escaped for JSON. Anything else in the text is sent as written.
function bodyFor(step, parameters) {
  if (step.body === undefined || step.body === null) return null;
  const text = typeof step.body === 'string' ? step.body : JSON.stringify(step.body);
  if (text.length > 100000) throw new ConfigError(`The body of step ${step.id} is larger than 100 KB.`);
  return text.replace(/\{\{\s*([A-Za-z][A-Za-z0-9_]{0,39})\s*\}\}/g, (_m, name) => {
    if (!Object.prototype.hasOwnProperty.call(parameters, name)) throw new ConfigError(`The body of step ${step.id} uses {{${name}}}, which is not a parameter of the flow.`);
    return JSON.stringify(String(parameters[name])).slice(1, -1);
  });
}

/** One run of a flow. Never throws for a policy block or a failed step: those are in the result. */
async function runFlow({ flow, values = {}, catalog, environment, token = '', allowWrite = false, allowEnv = [], transport, now = () => Date.now() }) {
  let inst;
  try { inst = flows.instantiate(flow, values); } catch (error) { throw new ConfigError(error instanceof Error ? error.message : 'The flow could not be read.'); }
  const missing = inst.steps.filter((s) => !catalog.chat.operations.some((o) => o.operationId === s.operationId)).map((s) => s.operationId);
  if (missing.length > 0) throw new ConfigError(`These APIs are not in the catalog, so the flow cannot run: ${missing.join(', ')}.`);
  const graphql = inst.steps.filter((s) => catalog.chat.operations.find((o) => o.operationId === s.operationId).protocol === 'graphql');
  if (graphql.length > 0) throw new ConfigError('Flows with GraphQL operations cannot be run from the command line yet.');

  const resolved = flows.resolveValues(flow, values);
  const bodies = new Map(flow.steps.map((st) => [st.id, bodyFor(st, resolved)]).filter(([, b]) => b !== null));
  const result = planner.plan({ steps: inst.steps, catalog: catalog.chat, environmentId: environment.environmentId, confirm: inst.confirm, options: { maxSteps: SETTINGS.maxSteps } });
  if (!result.ok || (result.missing && result.missing.length > 0)) throw new ConfigError(`The flow cannot be planned: ${(result.problems || []).map((p) => p.message).concat((result.missing || []).map((m) => `${m.stepId}.${m.field}: ${m.reason}`)).join(' ') || 'an input is missing.'}`);

  const productionOptIn = environment.production === true && policy.isAllowListed(allowEnv, environment);
  const guarded = guardian.guard(result, { catalog: catalog.chat, environment, productionOptIn, settings: SETTINGS });
  const verdict = policy.evaluate({ guard: guarded, environment, allowWrite, allowEnv });
  const blockReasons = [...verdict.reasons, ...(guarded.decision === 'block' ? guarded.reasons.filter((r) => !/is production\./.test(r) || verdict.ok) : [])];
  const steps = result.order.map((id) => result.steps.find((s) => s.id === id));
  const skeleton = (outcome, message) => steps.map((s) => { const op = catalog.chat.operations.find((o) => o.operationId === s.operationId); return { id: s.id, operationId: s.operationId, method: op.method, path: op.path, outcome, message: '' }; });
  if (blockReasons.length > 0) return { status: 'blocked', steps: skeleton('skipped'), message: `Not run: ${[...new Set(blockReasons)].join(' ')}`, reasons: [...new Set(blockReasons)] };

  const approval = { digest: guarded.digest, confirmations: guarded.requiredConfirmations, expiresAt: now() + 60000 };
  const records = [];
  const inner = headlessRunStep(environment, transport);
  const timings = [];
  const runStep = async (run) => { const t = Date.now(); const r = await inner(run); timings.push(typeof r.durationMs === 'number' ? r.durationMs : Date.now() - t); return r; };
  const outcome = await executor.execute(result, approval, {
    catalog: catalog.chat, environment, productionOptIn, settings: SETTINGS, now,
    buildRun: (step, chatOp, vals, env) => {
      const run = runBuilder.buildRun({ operation: catalog.operations.find((o) => o.operationId === chatOp.operationId), chatOperation: chatOp, values: vals, environment: env, token, useAccessToken: token !== '', runId: crypto.randomUUID() });
      return bodies.has(step.id) ? { ...run, body: { mode: 'raw', value: bodies.get(step.id) } } : run;
    },
    runStep,
    onStep: (record) => records.push(record),
  });
  if (outcome.status === 'refused') return { status: 'blocked', steps: skeleton('skipped'), message: `Not run: ${outcome.reason}`, reasons: [outcome.reason] };

  const byId = new Map(outcome.steps.map((r, i) => [r.stepId, { ...r, durationMs: timings[i] }]));
  let stopped = false;
  const out = steps.map((s) => {
    const op = catalog.chat.operations.find((o) => o.operationId === s.operationId);
    const base = { id: s.id, operationId: s.operationId, method: op.method, path: op.path };
    const r = byId.get(s.id);
    if (!r) {
      if (!stopped && outcome.stoppedAt === s.id) { stopped = true; return { ...base, outcome: outcome.status === 'blocked' ? 'blocked' : 'failed', message: outcome.reason || 'The step could not run.' }; }
      return { ...base, outcome: 'skipped', message: '' };
    }
    const status = r.response && r.response.status;
    const ok = r.resultClass === 'success' || r.resultClass === 'partial' ? status >= 200 && status < 300 : false;
    if (!ok) stopped = true;
    return { ...base, status, durationMs: r.durationMs, outcome: ok ? 'passed' : r.resultClass === 'policy-blocked' ? 'blocked' : 'failed', message: ok ? '' : (r.response && r.response.problems && r.response.problems[0]) || (status ? `HTTP ${status}` : outcome.reason || 'The request failed.') };
  });
  const blocked = out.some((s) => s.outcome === 'blocked');
  const failed = out.some((s) => s.outcome === 'failed');
  return { status: blocked ? 'blocked' : failed || !outcome.ok ? 'failed' : 'passed', steps: out, message: outcome.ok ? '' : outcome.reason };
}

module.exports = { loadCatalog, resolveEnvironment, tokenFor, runFlow, headlessRunStep, SETTINGS };
