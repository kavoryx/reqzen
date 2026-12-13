// Chat session service (step S38, doc 07 sections 3, 8 and 10). Holds each conversation, drives the S33 state machine, and exposes
// plain methods the IPC layer calls. Every method returns { ok, session: view } or { ok: false, problems }.
//
// The model (if any) can only help understand and rank; every checkpoint is a method the user's click calls:
//   send -> choose -> setInput / confirmBinding -> approve (digest + confirmations) -> run -> narrate.
// approve() dispatches the state machine's APPROVE (which re-checks the digest and the per-step confirmations), then runs the
// executor with the same guarded send function as request:run. Nothing here sends a request any other way.
//
// Limits: GraphQL operations are not offered in chat yet; the catalog given to discovery is REST only (see lib/chat/catalogAdapter).

const crypto = require('node:crypto');
const state = require('./state');
const router = require('./router');
const understander = require('./understander');
const discovery = require('./discovery');
const planner = require('./planner');
const guardian = require('./guardian');
const executor = require('./executor');
const narrator = require('./narrator');
const runBuilder = require('./runBuilder');
const { toChatCatalog } = require('./catalogAdapter');
const transcript = require('./transcript');
const flows = require('./flows');

const MAX_SESSIONS = 20;
const MAX_MESSAGES = 200;
const APPROVAL_TTL_MS = 10 * 60 * 1000;
const HELP = 'Describe what you want in plain words, for example "list the orders, then cancel the first one". I find matching APIs, you choose, I fill in the inputs, and nothing is sent until you press Approve. Typing "yes" never approves a plan.';
const fail = (...problems) => ({ ok: false, problems });
const short = (digest) => (digest ? `${digest.slice(0, 8)}…${digest.slice(-4)}` : '');

function createChatService(deps) {
  const now = deps.now || (() => Date.now());
  const newId = deps.newId || (() => `chat-${crypto.randomBytes(16).toString('hex')}`);
  const sessions = new Map();
  // The folders are read when used: the IPC layer is registered before the main process knows where the profile folder is.
  const valueOf = (v) => (typeof v === 'function' ? v() : v);
  let storeFile = '';
  let storeCache = null;
  const getFlowStore = () => {
    const file = valueOf(deps.flowsFile) || '';
    if (!file) return null;
    if (file !== storeFile) { storeFile = file; storeCache = flows.createStore(file, { now }); }
    return storeCache;
  };

  function catalog() {
    const all = toChatCatalog(deps.getOperations(), { schemas: deps.getSchemas ? deps.getSchemas() : {} });
    return { operations: all.operations.filter((o) => o.protocol !== 'graphql') };
  }
  const realOperation = (operationId) => (deps.getOperations() || []).find((o) => o && o.operationId === operationId);
  const environments = () => (deps.getEnvironments ? deps.getEnvironments() : []);
  const environmentOf = (id) => environments().find((e) => e.environmentId === id) || null;

  function log(session, role, text, kind = 'text') {
    const message = { id: `m${session.messages.length + 1}`, role, kind, text: String(text).slice(0, 4000), at: now() };
    session.messages.push(message);
    if (session.messages.length > MAX_MESSAGES) session.messages.splice(0, session.messages.length - MAX_MESSAGES);
    const tdir = valueOf(deps.transcriptDir); if (tdir) { try { transcript.append(tdir, session.id, { role, kind, text: message.text }, { now: now() }); } catch { /* a transcript problem never blocks the chat */ } }
    return message;
  }

  function create() {
    if (sessions.size >= MAX_SESSIONS) {
      const oldest = [...sessions.values()].sort((a, b) => a.updatedAt - b.updatedAt)[0];
      if (oldest) sessions.delete(oldest.id);
    }
    const id = newId();
    const session = { id, state: state.initialState(id), messages: [], goalInfo: {}, userInputs: {}, confirmed: new Set(), environmentId: '', useAccessToken: false, guard: null, run: null, outcome: null, notes: [], createdAt: now(), updatedAt: now() };
    sessions.set(id, session);
    return session;
  }
  const need = (id) => { const s = sessions.get(String(id)); if (!s) throw Object.assign(new Error('That conversation is no longer open.'), { code: 'E_CHAT_SESSION' }); return s; };
  const wrap = (fn) => async (...args) => {
    try { return await fn(...args); } catch (error) {
      if (error && (error.code === 'E_ILLEGAL_TRANSITION' || error.code === 'E_INVALID_EVENT' || error.code === 'E_CHAT_SESSION' || error.code === 'E_AI_BUDGET' || (error && error.name === 'FlowError'))) return fail(error.message);
      throw error;
    }
  };

  const modelChat = () => (typeof deps.getChat === 'function' ? deps.getChat() : typeof deps.chat === 'function' ? deps.chat : null);

  // --- view -------------------------------------------------------------------------------------------------------------------
  function candidateView(c, op) {
    return {
      operationId: c.operationId, label: op ? (op.summary || `${op.method} ${op.path}`) : c.operationId, method: op ? op.method : '', path: op ? op.path : '',
      service: op ? op.serviceName || op.serviceId : '', score: c.score, scorePct: Math.round(c.score * 100), parts: c.parts, why: c.why, warnings: c.warnings,
    };
  }
  // The state machine keeps only ids; the full steps (with their inputs) are the planner's result.
  function planSteps(session) {
    return session.state.context.plan && session.planResult ? session.planResult.steps : [];
  }
  function cardOf(session) {
    const ctx = session.state.context;
    const cat = catalog();
    const op = (id) => cat.operations.find((o) => o.operationId === id);
    switch (session.state.name) {
      case 'clarifying': return { type: 'question', question: ctx.question };
      case 'awaiting-choice':
        return { type: 'choice', error: ctx.error || '', goals: ctx.goals.map((g) => ({ id: g.id, text: g.text, chosen: g.chosen, candidates: (session.goalInfo[g.id] || []).filter((c) => g.candidates.includes(c.operationId)).map((c) => candidateView(c, op(c.operationId))) })) };
      case 'awaiting-inputs': return inputsCard(session, ctx, cat);
      case 'awaiting-approval': return approvalCard(session, ctx, cat);
      case 'executing': case 'step-failed': case 'narrating': return runCard(session, ctx);
      case 'done': return { type: 'result', ...(session.outcome || {}), steps: runSteps(session, ctx), ...flowInfo(session) };
      default: return null;
    }
  }
  function inputsCard(session, ctx, cat) {
    const steps = planSteps(session).map((s) => {
      const o = cat.operations.find((x) => x.operationId === s.operationId);
      return { id: s.id, goalId: s.goalId, operationId: s.operationId, label: o ? (o.summary || o.operationId) : s.operationId, method: o ? o.method : '', path: o ? o.path : '',
        inputs: (o ? o.params : []).map((p) => { const i = s.inputs[p.name]; return { name: p.name, in: p.in, required: p.required === true, type: p.type || '', enum: p.enum || null, source: i ? i.source : 'missing', value: i && 'value' in i ? i.value : '', expr: i ? i.expr || '' : '', from: i && i.from ? i.from.stepId : '', why: i && i.why ? i.why : [], confirmed: i ? i.source !== 'proposed' && i.confirmed !== false : false }; }) };
    });
    return { type: 'inputs', steps, missing: ctx.missing, environmentId: session.environmentId, productionOptIn: session.productionOptIn === true, environments: environments().map((e) => ({ environmentId: e.environmentId, name: e.name, production: e.production === true })), problems: session.planProblems || [] };
  }
  function approvalCard(session, ctx, cat) {
    const env = environmentOf(session.environmentId);
    const g = session.guard;
    const steps = planSteps(session).map((s) => {
      const o = cat.operations.find((x) => x.operationId === s.operationId);
      const per = g ? g.perStep.find((p) => p.stepId === s.id) : null;
      return { id: s.id, operationId: s.operationId, request: o && env ? runBuilder.previewRequest({ chatOperation: o, step: s, environment: env, useAccessToken: session.useAccessToken }) : null,
        write: !!(per && per.risk && per.risk.write), destructive: !!(per && per.risk && per.risk.destructive), needsConfirmation: !!(per && per.confirm), dryRun: !!(per && per.dryRun), reasons: per ? per.reasons : [] };
    });
    return { type: 'approval', digest: ctx.plan.digest, digestShort: short(ctx.plan.digest), environment: env ? { environmentId: env.environmentId, name: env.name, production: env.production === true } : null,
      steps, requiredConfirmations: ctx.plan.requiredConfirmations, writeCount: steps.filter((s) => s.write).length, destructiveCount: steps.filter((s) => s.destructive).length,
      blocked: g && g.decision === 'block' ? g.reasons : [], reasons: g ? g.reasons : [], defaultFocus: steps.some((s) => s.write) || (env && env.production) ? 'cancel' : 'approve',
      productionOptIn: session.productionOptIn === true, typeEnvironmentName: !!(env && env.production), useAccessToken: session.useAccessToken, expiresInMs: APPROVAL_TTL_MS };
  }
  function runSteps(session, ctx) {
    const records = (session.run && session.run.records) || [];
    return planSteps(session).map((s, i) => {
      const r = records.find((x) => x.stepId === s.id);
      const result = ctx.results.find((x) => x.stepId === s.id);
      const status = r ? (r.resultClass && ['failed', 'policy-blocked', 'network-error'].includes(r.resultClass) ? 'failed' : 'ok') : result && result.status === 'skipped' ? 'skipped' : i === ctx.stepIndex && session.state.name === 'executing' ? 'running' : 'pending';
      return { id: s.id, operationId: s.operationId, status, httpStatus: r && r.response ? r.response.status : null, resultClass: r ? r.resultClass : '', stored: !!r };
    });
  }
  // What "Save as flow" offers: only plans that were approved, and the literal inputs that could become parameters.
  function flowInfo(session) {
    if (!session.approved || !getFlowStore()) return { canSaveFlow: false, flowInputs: [] };
    const out = [];
    for (const step of planSteps(session)) for (const [name, input] of Object.entries(step.inputs || {})) if (input.source === 'user' || input.source === 'default') out.push({ stepId: step.id, input: name, value: String(input.value) });
    return { canSaveFlow: true, flowInputs: out };
  }
  function runCard(session, ctx) {
    return { type: 'run', state: session.state.name, steps: runSteps(session, ctx), error: ctx.error || '', canRetry: false, ...flowInfo(session) };
  }
  function view(session) {
    return { sessionId: session.id, state: session.state.name, messages: session.messages, card: cardOf(session), offline: !modelChat(), notes: session.notes, environmentId: session.environmentId, updatedAt: session.updatedAt };
  }
  const done = (session) => { session.updatedAt = now(); const v = view(session); if (deps.emit) { try { deps.emit(session.id, v); } catch { /* a listener cannot break the service */ } } return { ok: true, session: v }; };

  // --- planning ---------------------------------------------------------------------------------------------------------------
  function chosenSteps(session) {
    return session.state.context.goals.map((g, i) => ({ id: `s${i + 1}`, goalId: g.id, operationId: g.chosen, purpose: g.text, inputs: session.userInputs[`s${i + 1}`] || {} }));
  }
  function replan(session) {
    const ctx = session.state.context;
    const env = environmentOf(session.environmentId);
    const cat = catalog();
    if (!env) { session.planProblems = ['Choose an environment for this plan.']; }
    const result = planner.plan({ steps: chosenSteps(session), catalog: cat, environmentId: session.environmentId || 'none', confirm: [...session.confirmed], options: { maxSteps: (deps.settings && deps.settings().maxSteps) || undefined } });
    if (!result.ok) { session.planProblems = result.problems.map((p) => p.message); return null; }
    session.planProblems = env ? [] : session.planProblems;
    const steps = result.steps.map((s) => ({ ...s, goalId: ctx.goals[Number(s.id.slice(1)) - 1].id }));
    const withGoals = { ...result, steps };
    const g = guardian.guard(withGoals, { catalog: cat, environment: env, productionOptIn: session.productionOptIn === true, settings: deps.settings ? deps.settings() : undefined, recentRuns: session.recentRuns || 0 });
    session.guard = g;
    session.planResult = withGoals;
    return { plan: { digest: g.digest || 'f'.repeat(64), environmentId: result.environmentId, requiredConfirmations: g.requiredConfirmations, missing: result.missing, steps }, result: withGoals };
  }
  function pushPlan(session, event) {
    const built = replan(session);
    if (!built) return false;
    session.state = state.dispatch(session.state, { type: event, plan: built.plan });
    return true;
  }

  // --- public methods ---------------------------------------------------------------------------------------------------------
  const service = {
    start: wrap(async (options = {}) => { const s = create(); const env = options.environmentId || (deps.getActiveEnvironmentId ? deps.getActiveEnvironmentId() : ''); s.environmentId = environmentOf(env) ? env : ''; s.useAccessToken = options.useAccessToken === true; return done(s); }),

    get: wrap(async (id) => ({ ok: true, session: view(need(id)) })),
    list: wrap(async () => ({ ok: true, sessions: [...sessions.values()].sort((a, b) => b.updatedAt - a.updatedAt).map((s) => ({ sessionId: s.id, title: (s.messages.find((m) => m.role === 'user') || { text: 'New conversation' }).text.slice(0, 80), updatedAt: s.updatedAt, state: s.state.name })) })),
    remove: wrap(async (id) => { sessions.delete(String(id)); const tdir = valueOf(deps.transcriptDir); if (tdir) { try { transcript.remove(tdir, String(id)); } catch { /* already gone */ } } return { ok: true }; }),

    setEnvironment: wrap(async (id, environmentId, options = {}) => {
      const s = need(id);
      if (!environmentOf(environmentId)) return fail('That environment is not available.');
      s.environmentId = environmentId;
      s.useAccessToken = options.useAccessToken === true;
      s.productionOptIn = options.productionOptIn === true;
      if (['awaiting-inputs', 'awaiting-approval'].includes(s.state.name)) {
        const built = replan(s);
        if (built) { s.state = state.dispatch(s.state, { type: s.state.name === 'awaiting-approval' ? 'EDIT_INPUTS' : 'INPUTS_UPDATED', plan: built.plan }); tryComplete(s); }
      }
      return done(s);
    }),

    send: wrap(async (id, text) => {
      const s = need(id);
      const message = typeof text === 'string' ? text.trim() : '';
      if (!message) return fail('Type what you want to do.');
      if (message.length > 4000) return fail('That message is too long. Keep it under 4,000 characters.');
      log(s, 'user', message);
      const name = s.state.name;
      if (name === 'clarifying') { s.state = state.dispatch(s.state, { type: 'USER_ANSWER', text: message }); return startUnderstanding(s, s.state.context.text); }
      if (!['idle', 'done', 'cancelled', 'failed'].includes(name)) {
        const routed = router.routeByRules(message, { state: name });
        log(s, 'agent', routed.hint || 'Finish or cancel the current plan first. Use the buttons on the card above.');
        return done(s);
      }
      if (name !== 'idle') s.state = state.initialState(s.id);
      s.goalInfo = {}; s.userInputs = {}; s.confirmed = new Set(); s.guard = null; s.run = null; s.outcome = null; s.notes = [];
      const routed = await router.route(message, { state: 'idle', chat: modelChat() });
      if (routed.intent === 'help') { log(s, 'agent', HELP); return done(s); }
      if (routed.intent === 'settings') { log(s, 'agent', 'Open Settings from the sidebar to change models, environments or tokens. I cannot change settings from chat.'); return done(s); }
      if (routed.intent === 'reject') { log(s, 'agent', 'Okay. Nothing was sent.'); return done(s); }
      if (routed.intent === 'continue') { log(s, 'agent', routed.hint || 'There is no plan waiting. Tell me what you want to do.'); return done(s); }
      if (routed.intent === 'explain') return explain(s, message);
      s.state = state.dispatch(s.state, { type: 'USER_MESSAGE', text: message });
      return startUnderstanding(s, message);
    }),

    choose: wrap(async (id, goalId, operationId) => {
      const s = need(id);
      s.state = state.dispatch(s.state, { type: 'CHOOSE', goalId, operationId });
      if (s.state.name === 'planning') {
        if (!pushPlan(s, 'PLAN_READY')) { s.state = state.dispatch(s.state, { type: 'PLAN_FAILED', error: (s.planProblems || ['The plan could not be made.'])[0] }); }
        else tryComplete(s);
      }
      return done(s);
    }),

    changeChoice: wrap(async (id, goalId) => { const s = need(id); s.state = state.dispatch(s.state, { type: 'CHANGE_CHOICE', goalId }); return done(s); }),

    setInput: wrap(async (id, stepId, name, value) => {
      const s = need(id);
      if (!['awaiting-inputs', 'awaiting-approval'].includes(s.state.name)) return fail('Inputs can only be changed while the plan is being prepared.');
      const step = planSteps(s).find((x) => x.id === stepId);
      if (!step) return fail(`There is no step ${String(stepId).slice(0, 20)}.`);
      const op = catalog().operations.find((o) => o.operationId === step.operationId);
      if (!op || !op.params.some((p) => p.name === name)) return fail(`${String(name).slice(0, 40)} is not an input of this API.`);
      s.userInputs[stepId] = { ...(s.userInputs[stepId] || {}), [name]: String(value == null ? '' : value).slice(0, 2000) };
      if (s.userInputs[stepId][name] === '') delete s.userInputs[stepId][name];
      const built = replan(s);
      if (!built) return done(s);
      s.state = state.dispatch(s.state, { type: s.state.name === 'awaiting-approval' ? 'EDIT_INPUTS' : 'INPUTS_UPDATED', plan: built.plan });
      tryComplete(s);
      return done(s);
    }),

    confirmBinding: wrap(async (id, stepId, input) => {
      const s = need(id);
      if (!['awaiting-inputs', 'awaiting-approval'].includes(s.state.name)) return fail('Bindings can only be confirmed while the plan is being prepared.');
      s.confirmed.add(`${stepId}.${input}`);
      const built = replan(s);
      if (!built) return done(s);
      s.state = state.dispatch(s.state, { type: s.state.name === 'awaiting-approval' ? 'EDIT_INPUTS' : 'INPUTS_UPDATED', plan: built.plan });
      tryComplete(s);
      return done(s);
    }),

    cancel: wrap(async (id) => {
      const s = need(id);
      if (s.controller) s.controller.abort();
      if (['executing', 'step-failed'].includes(s.state.name)) { s.state = state.dispatch(s.state, { type: 'ABORT' }); }
      else if (!state.TERMINAL.includes(s.state.name)) s.state = { name: 'cancelled', context: s.state.context };
      log(s, 'agent', 'Cancelled. Nothing more will be sent.');
      return done(s);
    }),
  };

  // --- flows ------------------------------------------------------------------------------------------------------------------
  async function startUnderstanding(s, text) {
    const u = await understander.understand(text, { chat: modelChat() });
    if (u.goals.length === 0) {
      s.state = state.dispatch(s.state, { type: 'NEEDS_INFO', question: 'What would you like to do? For example: "list the orders, then cancel the first one".' });
      log(s, 'agent', s.state.context.question, 'question');
      return done(s);
    }
    const goals = u.goals.map((g, i) => ({ id: `g${i + 1}`, text: typeof g === 'string' ? g : g.text }));
    s.state = state.dispatch(s.state, { type: 'UNDERSTOOD', goals });
    const cat = catalog();
    if (cat.operations.length === 0) {
      s.state = state.dispatch(s.state, { type: 'NO_CANDIDATES', question: 'There are no APIs to choose from yet. Open or scan a snapshot first, then ask again.' });
      log(s, 'agent', s.state.context.question, 'question');
      return done(s);
    }
    const rerank = modelChat() ? discovery.rerankWithChat(modelChat()) : null;
    const previous = [];
    const candidates = {};
    for (const goal of goals) {
      const found = await discovery.discoverWithInfo({ query: goal.text, entities: u.entities, catalog: cat, embeddings: deps.embeddings || null, rerank, previous: [...previous], limit: 4 });
      for (const note of found.notes) if (!s.notes.includes(note)) s.notes.push(note);
      if (found.candidates.length === 0) {
        s.state = state.dispatch(s.state, { type: 'NO_CANDIDATES', question: `I could not find an API for "${goal.text.slice(0, 120)}". Describe it another way, or name the service or resource.` });
        log(s, 'agent', s.state.context.question, 'question');
        return done(s);
      }
      s.goalInfo[goal.id] = found.candidates.map((c) => ({ ...c, preselect: false }));
      const verdict = scoring.decide(found.candidates, deps.thresholds);
      if (verdict.action === 'preselect') s.goalInfo[goal.id][0].preselect = true;
      candidates[goal.id] = found.candidates;
      previous.push(found.candidates[0].operationId);
    }
    s.state = state.dispatch(s.state, { type: 'CANDIDATES_READY', candidates });
    log(s, 'agent', goals.length === 1 ? 'I found these APIs. Choose the one you mean.' : `I split this into ${goals.length} steps. Choose an API for each.`);
    return done(s);
  }

  async function explain(s, text) {
    const cat = catalog();
    const found = await discovery.discoverWithInfo({ query: text, catalog: cat, limit: 1 });
    const top = found.candidates[0];
    const op = top && cat.operations.find((o) => o.operationId === top.operationId);
    if (!op) log(s, 'agent', 'I could not find an API that matches that. Try naming the resource, for example "orders".');
    else {
      const required = op.params.filter((p) => p.required).map((p) => `${p.name} (${p.in})`);
      const optional = op.params.filter((p) => !p.required).map((p) => p.name);
      log(s, 'agent', `${op.summary || op.operationId}: ${op.method} ${op.path} in ${op.serviceName || op.serviceId}. ${required.length ? `Needs ${required.join(', ')}.` : 'Needs nothing else.'}${optional.length ? ` Optional: ${optional.slice(0, 8).join(', ')}.` : ''}${op.deprecated ? ' It is deprecated.' : ''}`);
    }
    return done(s);
  }

  function tryComplete(s) {
    const ctx = s.state.context;
    if (s.state.name === 'awaiting-inputs' && ctx.missing.length === 0 && s.planResult && s.planResult.ok) s.state = state.dispatch(s.state, { type: 'INPUTS_COMPLETE' });
  }

  function fieldsOf(record) {
    const request = record.request ? { method: record.request.method, url: record.request.url, headers: Object.fromEntries(Object.entries(record.request.headers || {}).map(([k, v]) => [k, /^(authorization|cookie|x-api-key)$/i.test(k) ? '[REDACTED]' : v])), body: record.request.body && record.request.body.value ? record.request.body.value : null } : null;
    return { stepId: record.stepId, operationId: record.operationId, inputs: record.inputs, request, response: record.response, resultClass: record.resultClass };
  }

  async function runPlan(s, approval, options) {
    const cat = catalog();
    const env = environmentOf(s.environmentId);
    const plan = s.planResult;
    s.run = { records: [] };
    s.controller = new AbortController();
    const finishFailure = (r) => {
      const ctx = s.state.context;
      if (s.state.name === 'executing') {
        const step = ctx.plan.steps[ctx.stepIndex];
        if (step) s.state = state.dispatch(s.state, { type: 'STEP_FAILED', stepId: step.id, error: String(r.reason || 'The step did not run.').slice(0, 500) });
      }
      s.outcome = { text: narrator.summarize(r), usedModel: false };
      log(s, 'agent', s.outcome.text, 'result');
    };
    let result;
    try {
      result = await executor.execute(plan, approval, {
        catalog: cat, environment: env, productionOptIn: s.productionOptIn === true, settings: deps.settings ? deps.settings() : undefined, signal: s.controller.signal, now,
        buildRun: (step, chatOp, values, environment) => runBuilder.buildRun({ operation: realOperation(chatOp.operationId), chatOperation: chatOp, values, environment, token: options.token, useAccessToken: s.useAccessToken, confirmEnvironment: options.confirmEnvironment, runId: `${s.id}-${step.id}` }),
        runStep: deps.runStep,
        onStep: (record) => {
          s.run.records.push(record);
          const bad = ['failed', 'policy-blocked', 'network-error'].includes(record.resultClass);
          s.state = state.dispatch(s.state, bad ? { type: 'STEP_FAILED', stepId: record.stepId, error: (record.response && record.response.problems && record.response.problems[0]) || `The step ended as ${record.resultClass}.` } : { type: 'STEP_OK', stepId: record.stepId, summary: record.response && record.response.status != null ? `HTTP ${record.response.status}` : '' });
          done(s);
        },
      });
    } catch (error) {
      result = { ok: false, status: 'failed', reason: error instanceof Error ? error.message : 'The run failed.', steps: s.run.records };
    }
    if (!result.ok) { finishFailure(result); return done(s); }
    const narration = await narrator.narrate({ question: s.messages.filter((m) => m.role === 'user').slice(-1)[0].text, run: result, chat: modelChat() });
    s.outcome = { text: narration.text, usedModel: narration.usedModel, note: narration.note || '' };
    log(s, 'agent', narration.text, 'result');
    if (s.state.name === 'narrating') s.state = state.dispatch(s.state, { type: 'NARRATED' });
    return done(s);
  }

  service.approve = wrap(async (id, input = {}) => {
    const s = need(id);
    if (s.state.name !== 'awaiting-approval') return fail('There is no plan waiting for approval.');
    const g = s.guard;
    if (!g || g.decision === 'block') return fail(...((g && g.reasons) || ['This plan cannot be run.']));
    const confirmations = Array.isArray(input.confirmations) ? input.confirmations.map(String) : [];
    s.state = state.dispatch(s.state, { type: 'APPROVE', digest: String(input.digest || ''), confirmations });
    const token = typeof input.token === 'string' ? input.token : '';
    if (token && deps.registerSecret) deps.registerSecret(token);
    s.useAccessToken = s.useAccessToken && token !== '';
    s.approved = true;
    log(s, 'user', `Approved plan ${short(g.digest)}.`, 'approval');
    const approval = { digest: g.digest, confirmations, expiresAt: now() + APPROVAL_TTL_MS };
    s.runPromise = runPlan(s, approval, { token, confirmEnvironment: typeof input.confirmEnvironment === 'string' ? input.confirmEnvironment : '' });
    return done(s);
  });
  const needStore = () => { const store = getFlowStore(); if (!store) throw Object.assign(new Error('Saved flows are not available.'), { name: 'FlowError', code: 'E_FLOW_STORE' }); return store; };
  service.listFlows = wrap(async () => ({ ok: true, flows: needStore().list() }));
  service.saveFlow = wrap(async (id, input = {}) => {
    const s = need(id);
    const store = needStore();
    if (!s.approved || !s.planResult) return fail('Only a plan you approved can be saved as a flow.');
    const draft = flows.fromPlan(s.planResult, { name: input.name, parameterize: input.parameterize });
    return { ok: true, flow: store.save(draft) };
  });
  service.renameFlow = wrap(async (flowId, name) => ({ ok: true, flow: needStore().rename(String(flowId), name) }));
  service.deleteFlow = wrap(async (flowId) => { needStore().remove(String(flowId)); return { ok: true }; });
  service.runFlow = wrap(async (flowId, values = {}, options = {}) => {
    const flow = needStore().get(String(flowId));
    if (!flow) return fail('That flow no longer exists.');
    const cat = catalog();
    const gone = flow.steps.filter((st) => !cat.operations.some((o) => o.operationId === st.operationId)).map((st) => st.operationId);
    if (gone.length > 0) return fail(`These APIs are not in the open snapshot, so the flow cannot run: ${gone.join(', ')}.`);
    const inst = flows.instantiate(flow, isObjectLike(values) ? values : {});
    const s = create();
    const env = options.environmentId || (deps.getActiveEnvironmentId ? deps.getActiveEnvironmentId() : '');
    s.environmentId = environmentOf(env) ? env : '';
    s.useAccessToken = options.useAccessToken === true;
    log(s, 'user', `Run flow: ${flow.name}`);
    s.state = state.dispatch(s.state, { type: 'USER_MESSAGE', text: `Run flow: ${flow.name}` });
    const goals = flow.steps.map((st, i) => ({ id: `g${i + 1}`, text: st.purpose || st.operationId }));
    s.state = state.dispatch(s.state, { type: 'UNDERSTOOD', goals });
    s.state = state.dispatch(s.state, { type: 'CANDIDATES_READY', candidates: Object.fromEntries(goals.map((g, i) => [g.id, [{ operationId: flow.steps[i].operationId }]])) });
    goals.forEach((g, i) => { s.goalInfo[g.id] = [{ operationId: flow.steps[i].operationId, score: 1, parts: {}, why: ['saved in this flow'], warnings: [], preselect: false }]; });
    inst.steps.forEach((st, i) => { s.userInputs[`s${i + 1}`] = st.inputs; });
    s.confirmed = new Set(inst.confirm);
    for (const g of goals) s.state = state.dispatch(s.state, { type: 'CHOOSE', goalId: g.id, operationId: flow.steps[goals.indexOf(g)].operationId });
    if (!pushPlan(s, 'PLAN_READY')) s.state = state.dispatch(s.state, { type: 'PLAN_FAILED', error: (s.planProblems || ['The flow could not be planned.'])[0] });
    else tryComplete(s);
    log(s, 'agent', `Flow "${flow.name}" is ready. Review it and approve it: a flow is never run without your approval.`);
    return done(s);
  });
  service.idle = async (id) => { const s = sessions.get(String(id)); if (s && s.runPromise) await s.runPromise; return { ok: true }; };
  service.openStep = wrap(async (id, stepId) => {
    const s = need(id);
    const record = s.run && s.run.records.find((r) => r.stepId === stepId);
    if (!record) return fail('That step has not run, so there is nothing to open.');
    return { ok: true, step: fieldsOf(record) };
  });

  return service;
}

const isObjectLike = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const scoring = require('./scoring');

module.exports = { createChatService, APPROVAL_TTL_MS, HELP, short };
