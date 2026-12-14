'use strict';
// The five tools an assistant can call (step S43), plus check_action so it can ask what became of an action it queued.
// Every tool works on the profile's view of the catalog: services outside its scope are not listed, described or planned.
// None of them sends a request. `invoke` only queues a pending action for the user to approve in the app.
const guardian = require('../chat/guardian');
const digestModule = require('../chat/digest');
const runBuilder = require('../chat/runBuilder');
const profiles = require('./profiles');
const searchModule = require('../chat/searchModule');
const { planFor } = require('./approvals');

const MAX_QUERY = 300;
const MAX_INPUT_VALUE = 2000;

const TOOL_DEFINITIONS = [
  { name: 'search_catalog', description: 'Search the APIs this profile may see. Returns short rows; use describe_operation for details.', inputSchema: { type: 'object', properties: { query: { type: 'string', maxLength: MAX_QUERY }, limit: { type: 'integer', minimum: 1, maximum: 20 } }, required: ['query'], additionalProperties: false } },
  { name: 'describe_operation', description: 'Describe one API: parameters, what it returns, and whether it changes data.', inputSchema: { type: 'object', properties: { operationId: { type: 'string' } }, required: ['operationId'], additionalProperties: false } },
  { name: 'plan_request', description: 'Check inputs for an API and show the exact request that would be made, without sending anything.', inputSchema: { type: 'object', properties: { operationId: { type: 'string' }, inputs: { type: 'object' }, environmentId: { type: 'string' } }, required: ['operationId'], additionalProperties: false } },
  { name: 'invoke', description: 'Ask to run an API. This never sends: it queues an action that the user must approve in Reqzen.', inputSchema: { type: 'object', properties: { operationId: { type: 'string' }, inputs: { type: 'object' }, environmentId: { type: 'string' } }, required: ['operationId', 'environmentId'], additionalProperties: false } },
  { name: 'list_environments', description: 'List the environments this profile may use.', inputSchema: { type: 'object', properties: {}, additionalProperties: false } },
  { name: 'check_action', description: 'Ask what happened to an action you queued with invoke.', inputSchema: { type: 'object', properties: { actionId: { type: 'string' } }, required: ['actionId'], additionalProperties: false } },
];

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (code, reason) => ({ ok: false, code, reason });

function cleanInputs(raw) {
  if (raw === undefined) return { ok: true, values: {} };
  if (!isObject(raw)) return { ok: false, reason: 'inputs must be an object of names and values.' };
  const values = {};
  for (const [name, value] of Object.entries(raw).slice(0, 50)) {
    if (!/^[A-Za-z0-9_.\-[\]]{1,100}$/.test(name)) return { ok: false, reason: `"${name.slice(0, 40)}" is not a usable input name.` };
    if (value !== null && typeof value === 'object') return { ok: false, reason: `Input ${name} must be a plain value (text, number or true/false).` };
    values[name] = typeof value === 'string' ? value.slice(0, MAX_INPUT_VALUE) : value;
  }
  return { ok: true, values };
}

const isWrite = (op) => !guardian.READ_METHODS.has(guardian.methodOf(op));

function createTools(deps) {
  const view = () => {
    const chat = deps.chatCatalog();
    return { operations: chat.filter((o) => o.protocol !== 'graphql' && !o.internal) };
  };
  const environmentsFor = (profile) => deps.getEnvironments().filter((e) => profiles.environmentAllowed(profile, e).ok);
  const visible = (profile) => view().operations.filter((o) => profiles.scopeFor(profile, o.serviceId));
  const find = (profile, operationId) => visible(profile).find((o) => o.operationId === operationId) || null;
  const row = (op) => ({ operationId: op.operationId, method: op.method, path: op.path, summary: op.summary, service: op.serviceName || op.serviceId, changesData: isWrite(op) });

  const handlers = {
    async search_catalog({ profile }, args) {
      const query = typeof args.query === 'string' ? args.query.trim().slice(0, MAX_QUERY) : '';
      if (!query) return fail('E_INPUT', 'Give a short search text.');
      const limit = Number.isInteger(args.limit) ? Math.min(20, Math.max(1, args.limit)) : 8;
      const search = await searchModule.load();
      const candidates = visible(profile).map((o) => ({ ...o, service: o.serviceName || o.serviceId }));
      const ranked = search.rankApiSearch(query, candidates).slice(0, limit).map((r) => row(r.candidate));
      return { ok: true, results: ranked, total: ranked.length };
    },

    async describe_operation({ profile }, args) {
      const op = find(profile, String(args.operationId || ''));
      if (!op) return fail('E_UNKNOWN', 'No such API for this profile.');
      return { ok: true, operation: { ...row(op), description: op.description, deprecated: op.deprecated === true, params: op.params, returns: op.returns, responseFields: (op.responseFields || []).slice(0, 40), contractComplete: op.schemaComplete !== false } };
    },

    async list_environments({ profile }) {
      return { ok: true, environments: environmentsFor(profile).map((e) => ({ environmentId: e.environmentId, name: e.name, production: e.production === true })) };
    },

    async plan_request({ profile }, args) {
      const prepared = prepare(profile, args);
      if (!prepared.ok) return prepared;
      const { op, environment, values } = prepared;
      const plan = planFor(op, values, environment);
      const guarded = guardian.guard(plan, { catalog: { operations: [op] }, environment, productionOptIn: prepared.productionAllowed, settings: deps.settings ? deps.settings() : undefined });
      const preview = runBuilder.previewRequest({ chatOperation: op, step: plan.steps[0], environment, useAccessToken: true });
      return { ok: true, request: preview, missing: missingInputs(op, values), decision: guarded.decision, reasons: guarded.reasons, needsApproval: true, digest: guarded.digest || digestModule.digest(plan, { operations: [op] }) };
    },

    async invoke({ profile, session }, args) {
      const prepared = prepare(profile, args);
      if (!prepared.ok) return prepared;
      const { op, environment, values } = prepared;
      const missing = missingInputs(op, values);
      if (missing.length > 0) return fail('E_INPUT', `Missing required input: ${missing.join(', ')}.`);
      if (session.actions >= profile.maxSteps) return fail('E_BUDGET', `This session has already queued ${profile.maxSteps} action${profile.maxSteps === 1 ? '' : 's'}, which is the limit for this profile.`);
      const made = deps.approvals.create({ sessionId: session.id, profileId: profile.id, profileName: profile.name, chatOperation: op, inputs: values, environment, productionAllowed: prepared.productionAllowed });
      if (!made.ok) return fail(made.code, made.reason);
      session.actions += 1;
      const a = made.action;
      return { ok: true, status: 'pending-approval', actionId: a.actionId, expiresAt: a.expiresAt, request: a.preview, digest: a.digest, note: 'Nothing was sent. The user has to approve this in Reqzen. Use check_action to see what happened.' };
    },

    async check_action({ session }, args) {
      const a = deps.approvals.get(String(args.actionId || ''));
      if (!a || a.sessionId !== session.id) return fail('E_UNKNOWN', 'No such action in this session.');
      return { ok: true, actionId: a.actionId, status: a.status, result: a.result };
    },
  };

  function prepare(profile, args) {
    const op = find(profile, String(args.operationId || ''));
    if (!op) return fail('E_UNKNOWN', 'No such API for this profile.');
    const environment = deps.getEnvironments().find((e) => e.environmentId === args.environmentId);
    if (!environment) return fail('E_ENVIRONMENT', 'Name an environment from list_environments.');
    const access = profiles.checkAccess(profile, { serviceId: op.serviceId, write: isWrite(op) }, environment, deps.now());
    if (!access.ok) return fail(access.code, access.reason);
    const cleaned = cleanInputs(args.inputs);
    if (!cleaned.ok) return fail('E_INPUT', cleaned.reason);
    // A profile that lists a production environment by name has allowed it; the approval step still asks the user.
    const productionAllowed = environment.production === true && profile.environments !== null && profile.environments.includes(environment.environmentId);
    return { ok: true, op, environment, values: cleaned.values, productionAllowed };
  }

  function missingInputs(op, values) {
    return (op.params || []).filter((p) => p.required && p.default === undefined && (values[p.name] === undefined || values[p.name] === '')).map((p) => p.name);
  }

  return { definitions: TOOL_DEFINITIONS, call: (name, context, args) => (Object.prototype.hasOwnProperty.call(handlers, name) ? handlers[name](context, isObject(args) ? args : {}) : Promise.resolve(fail('E_TOOL', 'There is no such tool.'))) };
}

module.exports = { createTools, TOOL_DEFINITIONS, cleanInputs };
