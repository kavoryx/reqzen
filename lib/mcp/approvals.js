'use strict';
// The in-app approval queue for actions an assistant asked for (step S43, SEC-N02, N11, N13).
// An assistant can only ever add a PENDING action. Nothing is sent until the user approves it in the app, and approval goes through
// the chat executor: the guardian, the digest check and the same guarded send function a manual send uses.
//   create({ sessionId, profileId, chatOperation, inputs, environment, ... }) -> action
//   approve(actionId, { digest, token, useAccessToken, confirmEnvironment }) -> Promise<action>   (only the app's own UI calls this)
//   reject(actionId) / get / list / sweep
// An action holds the exact request preview (token masked), the plan digest and an expiry. Approving needs the digest the user was shown,
// so a card that changed underneath them cannot be approved. Each action can be decided once.
const crypto = require('node:crypto');
const digestModule = require('../chat/digest');
const guardian = require('../chat/guardian');
const executor = require('../chat/executor');
const runBuilder = require('../chat/runBuilder');
const { redactForModel } = require('../redaction');

const DEFAULT_TTL_MS = 10 * 60 * 1000;
const MAX_QUEUE = 50;
const MAX_RESULT_CHARS = 8000;

function planFor(chatOperation, inputs, environment) {
  const stepInputs = {};
  for (const [name, value] of Object.entries(inputs || {})) stepInputs[name] = { source: 'user', value };
  return { environmentId: environment.environmentId, steps: [{ id: 's1', operationId: chatOperation.operationId, dependsOn: [], inputs: stepInputs }], missing: [] };
}

function createApprovalQueue({ now = () => Date.now(), ttlMs = DEFAULT_TTL_MS, audit, getOperations, getRawOperation, runStep, settings } = {}) {
  const actions = new Map();
  const log = (event) => { if (audit) audit.append(event); };
  const view = (a) => ({ actionId: a.actionId, sessionId: a.sessionId, profileId: a.profileId, profileName: a.profileName, status: a.status, createdAt: a.createdAt, expiresAt: a.expiresAt, decidedAt: a.decidedAt || null, operationId: a.operationId, environment: a.environment, preview: a.preview, digest: a.digest, risk: a.risk, requiresEnvironmentName: a.requiresEnvironmentName, result: a.result || null });

  function sweep() {
    const t = now();
    for (const a of actions.values()) if (a.status === 'pending' && a.expiresAt <= t) { a.status = 'expired'; a.decidedAt = t; log({ type: 'action', event: 'expired', actionId: a.actionId, profileId: a.profileId }); }
    if (actions.size > MAX_QUEUE * 4) for (const [id, a] of actions) if (a.status !== 'pending' && actions.size > MAX_QUEUE * 2) actions.delete(id);
  }

  return {
    create({ sessionId, profileId, profileName = '', chatOperation, inputs = {}, environment, productionAllowed = false }) {
      sweep();
      if ([...actions.values()].filter((a) => a.status === 'pending').length >= MAX_QUEUE) return { ok: false, code: 'E_QUEUE_FULL', reason: 'Too many actions are waiting for approval. Decide some in Reqzen first.' };
      const plan = planFor(chatOperation, inputs, environment);
      const g = guardian.guard(plan, { catalog: { operations: [chatOperation] }, environment, productionOptIn: productionAllowed, settings: settings ? settings() : undefined });
      if (g.decision === 'block') return { ok: false, code: 'E_BLOCKED', reason: g.reasons.join(' ') || 'This action is not allowed.' };
      const step = plan.steps[0];
      const preview = runBuilder.previewRequest({ chatOperation, step: { ...step, inputs: step.inputs }, environment, useAccessToken: true });
      const action = {
        actionId: `act-${crypto.randomBytes(8).toString('hex')}`, sessionId, profileId, profileName, status: 'pending', createdAt: now(), expiresAt: now() + ttlMs,
        operationId: chatOperation.operationId, environment: { environmentId: environment.environmentId, name: environment.name, production: environment.production === true },
        plan, chatOperation, preview, digest: g.digest, risk: g.perStep[0] ? g.perStep[0].risk : {}, requiresEnvironmentName: g.perStep[0] ? g.perStep[0].typeEnvironmentName === true || environment.production === true : false,
        productionAllowed: productionAllowed === true, confirmations: g.requiredConfirmations,
        // The full environment (with its address) stays here; the view an agent or the page gets never carries it.
        envFull: { ...environment },
      };
      actions.set(action.actionId, action);
      log({ type: 'action', event: 'queued', actionId: action.actionId, profileId, operationId: action.operationId, environmentId: environment.environmentId, digest: action.digest });
      return { ok: true, action: view(action) };
    },

    get(actionId) { sweep(); const a = actions.get(actionId); return a ? view(a) : null; },
    /** The queue for the app. `sessionId` limits it to one session (what an agent may ask about). */
    list({ status, sessionId } = {}) { sweep(); return [...actions.values()].filter((a) => (!status || a.status === status) && (!sessionId || a.sessionId === sessionId)).sort((a, b) => b.createdAt - a.createdAt).map(view); },
    pendingCount() { sweep(); return [...actions.values()].filter((a) => a.status === 'pending').length; },

    reject(actionId) {
      sweep();
      const a = actions.get(actionId);
      if (!a || a.status !== 'pending') return { ok: false, reason: 'That action is no longer waiting.' };
      a.status = 'rejected'; a.decidedAt = now();
      log({ type: 'action', event: 'rejected', actionId, profileId: a.profileId });
      return { ok: true, action: view(a) };
    },

    /** Called only from the app's own approval UI, with the digest the user saw. */
    async approve(actionId, { digest, token = '', useAccessToken = false, confirmEnvironment = '' } = {}) {
      sweep();
      const a = actions.get(actionId);
      if (!a) return { ok: false, code: 'E_UNKNOWN', reason: 'That action does not exist.' };
      if (a.status !== 'pending') return { ok: false, code: 'E_DECIDED', reason: a.status === 'expired' ? 'That action expired. Ask the assistant to try again.' : 'That action was already decided.' };
      const operations = getOperations();
      const reject = (code, reason) => { log({ type: 'action', event: 'approval-refused', actionId, profileId: a.profileId, code }); return { ok: false, code, reason }; };
      if (typeof digest !== 'string' || !digestModule.verify(a.plan, digest, { operations: [a.chatOperation] }) || digest !== a.digest) return reject('E_DIGEST', 'The action changed or the approval is not for it. Review it again.');
      if (a.requiresEnvironmentName && a.environment.name && confirmEnvironment !== a.environment.name) return reject('E_ENVIRONMENT_NAME', `Type the environment name (${a.environment.name}) to confirm.`);
      a.status = 'running'; a.decidedAt = now();
      log({ type: 'action', event: 'approved', actionId, profileId: a.profileId, digest: a.digest });
      const environment = { ...a.envFull, enabled: true };
      let outcome;
      try {
        outcome = await executor.execute(a.plan, { digest: a.digest, confirmations: a.confirmations, expiresAt: now() + 60000 }, {
          catalog: { operations: [a.chatOperation] }, environment, productionOptIn: a.productionAllowed, settings: settings ? settings() : undefined, now,
          buildRun: (step, chatOp, values, env) => runBuilder.buildRun({ operation: getRawOperation(chatOp.operationId), chatOperation: chatOp, values, environment: env, token, useAccessToken, confirmEnvironment }),
          runStep,
        });
      } catch (error) { outcome = { ok: false, status: 'failed', reason: error instanceof Error ? error.message : 'The request failed.', steps: [] }; }
      const record = outcome.steps && outcome.steps[0];
      const body = record && record.response ? String(record.response.body || '') : '';
      a.status = outcome.ok ? 'done' : 'failed';
      a.result = redactForModel({ status: record && record.response ? record.response.status : null, ok: outcome.ok === true, note: outcome.ok ? '' : String(outcome.reason || ''), body: body.length > MAX_RESULT_CHARS ? `${body.slice(0, MAX_RESULT_CHARS)}…` : body });
      log({ type: 'action', event: a.status, actionId, profileId: a.profileId, httpStatus: a.result.status });
      return { ok: outcome.ok === true, action: view(a), reason: outcome.ok ? '' : String(outcome.reason || '') };
    },
  };
}

module.exports = { createApprovalQueue, planFor, DEFAULT_TTL_MS, MAX_QUEUE };
