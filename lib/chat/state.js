// The chat agent's conversation state machine (step S33, doc 07 section 3). Pure: no clock, no network, no model.
//
//   initialState(sessionId) -> state
//   dispatch(state, event)  -> nextState        (throws on an illegal transition or a malformed event)
//
// A state is { name, context }. Nothing is ever changed in place.
//
// The model only ever proposes (it can cause UNDERSTOOD, CANDIDATES_READY, PLAN_READY and so on to be dispatched by the orchestrator);
// this table decides what is allowed. There are three human checkpoints, and no way around them:
//   1. awaiting-choice    every goal needs an API chosen with CHOOSE
//   2. awaiting-inputs    the plan must have no missing inputs before INPUTS_COMPLETE is accepted
//   3. awaiting-approval  APPROVE with the digest of exactly this plan (and a confirmation for every risky step) is the ONLY way to executing
//
// Any change to the plan (EDIT_INPUTS, INPUTS_UPDATED, CHANGE_CHOICE) clears the approval, so an approved digest can never be reused.

const STATES = Object.freeze([
  'idle', 'understanding', 'clarifying', 'discovering', 'awaiting-choice', 'planning', 'awaiting-inputs',
  'awaiting-approval', 'executing', 'step-failed', 'narrating', 'done', 'cancelled', 'failed',
]);
const TERMINAL = Object.freeze(['done', 'cancelled', 'failed']);
const MAX_TEXT = 4000;
const MAX_GOALS = 8;
const MAX_STEPS = 12;
const DIGEST = /^[a-f0-9]{64}$/;
const ID = /^[A-Za-z0-9_.:-]{1,200}$/;

class IllegalTransitionError extends Error {
  constructor(from, eventType, reason) {
    super(`Cannot ${eventType} while ${from}${reason ? `: ${reason}` : '.'}`);
    this.name = 'IllegalTransitionError';
    this.code = 'E_ILLEGAL_TRANSITION';
    this.from = from;
    this.eventType = eventType;
  }
}
class InvalidEventError extends Error {
  constructor(eventType, reason) {
    super(`The ${eventType} event is not valid: ${reason}`);
    this.name = 'InvalidEventError';
    this.code = 'E_INVALID_EVENT';
    this.eventType = eventType;
  }
}

function initialState(sessionId) {
  return { name: 'idle', context: fresh(String(sessionId || '')) };
}

function fresh(sessionId) {
  return { sessionId, text: '', question: '', goals: [], plan: null, missing: [], approval: null, stepIndex: 0, resumeFrom: 0, results: [], error: '', outcome: '' };
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
function text(event, key, { optional = false } = {}) {
  const value = event[key];
  if (value === undefined && optional) return '';
  if (typeof value !== 'string' || value.trim() === '' || value.length > MAX_TEXT) throw new InvalidEventError(event.type, `${key} must be non-empty text of at most ${MAX_TEXT} characters`);
  return value.trim();
}
function id(event, key) {
  const value = event[key];
  if (typeof value !== 'string' || !ID.test(value)) throw new InvalidEventError(event.type, `${key} is not a valid id`);
  return value;
}

/** Checks a plan and returns a copy holding only what the machine keeps. `goals` are the goals with a chosen API. */
function readPlan(event, goals) {
  const plan = event.plan;
  if (!isObject(plan)) throw new InvalidEventError(event.type, 'plan is missing');
  if (typeof plan.digest !== 'string' || !DIGEST.test(plan.digest)) throw new InvalidEventError(event.type, 'plan.digest must be a sha-256 hex digest');
  if (!Array.isArray(plan.steps) || plan.steps.length === 0 || plan.steps.length > MAX_STEPS) throw new InvalidEventError(event.type, `plan.steps must hold 1 to ${MAX_STEPS} steps`);
  const seen = new Set();
  const steps = plan.steps.map((step) => {
    if (!isObject(step)) throw new InvalidEventError(event.type, 'a step is not an object');
    const stepId = id(step, 'id');
    if (seen.has(stepId)) throw new InvalidEventError(event.type, `step id ${stepId} is used twice`);
    seen.add(stepId);
    const goalId = id(step, 'goalId');
    const operationId = id(step, 'operationId');
    const goal = goals.find((g) => g.id === goalId);
    if (!goal) throw new InvalidEventError(event.type, `step ${stepId} belongs to an unknown goal`);
    if (goal.chosen !== operationId) throw new InvalidEventError(event.type, `step ${stepId} uses an API that was not the one chosen for its goal`);
    return { id: stepId, goalId, operationId };
  });
  const confirmations = Array.isArray(plan.requiredConfirmations) ? plan.requiredConfirmations : [];
  for (const c of confirmations) if (!seen.has(c)) throw new InvalidEventError(event.type, `confirmation for unknown step ${String(c)}`);
  const missing = Array.isArray(plan.missing) ? plan.missing : [];
  for (const m of missing) {
    if (!isObject(m) || !seen.has(m.stepId) || typeof m.field !== 'string' || m.field === '') throw new InvalidEventError(event.type, 'a missing input must name a step and a field');
  }
  return {
    plan: { digest: plan.digest, steps, requiredConfirmations: [...new Set(confirmations)], environmentId: typeof plan.environmentId === 'string' ? plan.environmentId : '' },
    missing: missing.map((m) => ({ stepId: m.stepId, field: m.field.slice(0, 200) })),
  };
}

const withContext = (state, name, patch) => ({ name, context: { ...state.context, ...patch } });
const clearPlan = { plan: null, missing: [], approval: null, stepIndex: 0, resumeFrom: 0, results: [] };

const TRANSITIONS = {
  idle: {
    USER_MESSAGE: (s, e) => withContext({ context: fresh(s.context.sessionId) }, 'understanding', { text: text(e, 'text') }),
  },
  understanding: {
    UNDERSTOOD: (s, e) => {
      if (!Array.isArray(e.goals) || e.goals.length === 0 || e.goals.length > MAX_GOALS) throw new InvalidEventError(e.type, `goals must hold 1 to ${MAX_GOALS} goals`);
      const ids = new Set();
      const goals = e.goals.map((g) => {
        if (!isObject(g)) throw new InvalidEventError(e.type, 'a goal is not an object');
        const goalId = id(g, 'id');
        if (ids.has(goalId)) throw new InvalidEventError(e.type, `goal id ${goalId} is used twice`);
        ids.add(goalId);
        return { id: goalId, text: text(g, 'text'), candidates: [], chosen: '' };
      });
      return withContext(s, 'discovering', { goals, question: '' });
    },
    NEEDS_INFO: (s, e) => withContext(s, 'clarifying', { question: text(e, 'question') }),
  },
  clarifying: {
    USER_ANSWER: (s, e) => withContext(s, 'understanding', { text: `${s.context.text}\n${text(e, 'text')}`.slice(-MAX_TEXT), question: '' }),
  },
  discovering: {
    CANDIDATES_READY: (s, e) => {
      if (!isObject(e.candidates)) throw new InvalidEventError(e.type, 'candidates must map each goal id to a list');
      const goals = s.context.goals.map((g) => {
        const list = e.candidates[g.id];
        if (!Array.isArray(list) || list.length === 0) throw new InvalidEventError(e.type, `goal ${g.id} has no candidates`);
        const ids = list.map((c) => { if (!isObject(c)) throw new InvalidEventError(e.type, 'a candidate is not an object'); return id(c, 'operationId'); });
        return { ...g, candidates: [...new Set(ids)], chosen: '' };
      });
      return withContext(s, 'awaiting-choice', { goals });
    },
    NO_CANDIDATES: (s, e) => withContext(s, 'clarifying', { question: text(e, 'question') }),
  },
  'awaiting-choice': {
    CHOOSE: (s, e) => {
      const goalId = id(e, 'goalId');
      const operationId = id(e, 'operationId');
      const goal = s.context.goals.find((g) => g.id === goalId);
      if (!goal) throw new InvalidEventError(e.type, `unknown goal ${goalId}`);
      if (!goal.candidates.includes(operationId)) throw new InvalidEventError(e.type, `${operationId} was not offered for this goal`);
      const goals = s.context.goals.map((g) => (g.id === goalId ? { ...g, chosen: operationId } : g));
      return withContext(s, goals.every((g) => g.chosen) ? 'planning' : 'awaiting-choice', { goals, ...clearPlan, error: '' });
    },
    REFINE: (s, e) => {
      const goalId = id(e, 'goalId');
      if (!s.context.goals.some((g) => g.id === goalId)) throw new InvalidEventError(e.type, `unknown goal ${goalId}`);
      const goals = s.context.goals.map((g) => (g.id === goalId ? { ...g, text: text(e, 'text'), candidates: [], chosen: '' } : g));
      return withContext(s, 'discovering', { goals, ...clearPlan });
    },
  },
  planning: {
    PLAN_READY: (s, e) => {
      const { plan, missing } = readPlan(e, s.context.goals);
      if (plan.steps.length !== s.context.goals.length) throw new InvalidEventError(e.type, 'the plan must have one step for each goal');
      return withContext(s, 'awaiting-inputs', { plan, missing, approval: null, resumeFrom: 0, error: '' });
    },
    PLAN_FAILED: (s, e) => withContext(s, 'awaiting-choice', { ...clearPlan, error: text(e, 'error') }),
  },
  'awaiting-inputs': {
    INPUTS_UPDATED: (s, e) => {
      const { plan, missing } = readPlan(e, s.context.goals);
      return withContext(s, 'awaiting-inputs', { plan, missing, approval: null });
    },
    INPUTS_COMPLETE: (s) => {
      if (s.context.missing.length > 0) throw new IllegalTransitionError('awaiting-inputs', 'INPUTS_COMPLETE', `${s.context.missing.length} input(s) are still missing`);
      return withContext(s, 'awaiting-approval', {});
    },
    CHANGE_CHOICE: changeChoice,
  },
  'awaiting-approval': {
    APPROVE: (s, e) => {
      const plan = s.context.plan;
      if (!plan) throw new IllegalTransitionError('awaiting-approval', 'APPROVE', 'there is no plan');
      if (s.context.missing.length > 0) throw new IllegalTransitionError('awaiting-approval', 'APPROVE', 'inputs are missing');
      if (typeof e.digest !== 'string' || e.digest !== plan.digest) throw new IllegalTransitionError('awaiting-approval', 'APPROVE', 'the digest is not the digest of the plan shown');
      const confirmed = new Set(Array.isArray(e.confirmations) ? e.confirmations : []);
      const unconfirmed = plan.requiredConfirmations.filter((stepId) => !confirmed.has(stepId));
      if (unconfirmed.length > 0) throw new IllegalTransitionError('awaiting-approval', 'APPROVE', `step ${unconfirmed[0]} needs its own confirmation`);
      return withContext(s, 'executing', { approval: { digest: plan.digest, confirmations: [...plan.requiredConfirmations] }, stepIndex: s.context.resumeFrom || 0, error: '' });
    },
    EDIT_INPUTS: (s, e) => {
      const { plan, missing } = readPlan(e, s.context.goals);
      return withContext(s, 'awaiting-inputs', { plan, missing, approval: null });
    },
    CHANGE_CHOICE: changeChoice,
  },
  executing: {
    STEP_OK: (s, e) => {
      const step = currentStep(s, e);
      const results = [...s.context.results, { stepId: step.id, status: 'ok', summary: typeof e.summary === 'string' ? e.summary.slice(0, 500) : '' }];
      return advance(s, results);
    },
    STEP_FAILED: (s, e) => {
      const step = currentStep(s, e);
      return withContext(s, 'step-failed', { error: text(e, 'error'), results: [...s.context.results, { stepId: step.id, status: 'failed', summary: '' }] });
    },
  },
  'step-failed': {
    RETRY: (s) => resume(s, { results: s.context.results.slice(0, -1), error: '' }),
    SKIP: (s) => {
      const failed = s.context.results[s.context.results.length - 1];
      const results = [...s.context.results.slice(0, -1), { ...failed, status: 'skipped' }];
      return advance(requireApproved(s, 'SKIP'), results);
    },
    EDIT: (s) => withContext(s, 'awaiting-inputs', { approval: null, resumeFrom: s.context.stepIndex, results: s.context.results.slice(0, -1), error: '' }),
    ABORT: (s) => withContext(s, 'done', { outcome: 'aborted' }),
  },
  narrating: {
    NARRATED: (s) => finish(s),
    NARRATION_SKIPPED: (s) => finish(s),
  },
  done: {},
  cancelled: {},
  failed: {},
};

function changeChoice(s, e) {
  const goalId = id(e, 'goalId');
  if (!s.context.goals.some((g) => g.id === goalId)) throw new InvalidEventError(e.type, `unknown goal ${goalId}`);
  const goals = s.context.goals.map((g) => (g.id === goalId ? { ...g, chosen: '' } : g));
  return withContext(s, 'awaiting-choice', { goals, ...clearPlan });
}

function currentStep(s, e) {
  const step = s.context.plan && s.context.plan.steps[s.context.stepIndex];
  if (!step) throw new IllegalTransitionError('executing', e.type, 'there is no step to run');
  if (e.stepId !== step.id) throw new IllegalTransitionError('executing', e.type, `step ${String(e.stepId)} is not the current step (${step.id})`);
  return step;
}

function requireApproved(s, eventType) {
  const a = s.context.approval;
  if (!a || !s.context.plan || a.digest !== s.context.plan.digest) throw new IllegalTransitionError(s.name, eventType, 'the plan is not approved');
  return s;
}

function resume(s, patch) {
  requireApproved(s, 'RETRY');
  return withContext(s, 'executing', patch);
}

function advance(s, results) {
  const next = s.context.stepIndex + 1;
  const last = next >= s.context.plan.steps.length;
  return withContext(s, last ? 'narrating' : 'executing', { results, stepIndex: next });
}

function finish(s) {
  const skipped = s.context.results.some((r) => r.status === 'skipped');
  return withContext(s, 'done', { outcome: skipped ? 'completed-with-skips' : 'completed' });
}

function dispatch(state, event) {
  if (!isObject(state) || !STATES.includes(state.name) || !isObject(state.context)) throw new TypeError('dispatch needs a state from initialState or an earlier dispatch.');
  if (!isObject(event) || typeof event.type !== 'string') throw new InvalidEventError(String(event && event.type), 'an event needs a type');
  let next;
  if (event.type === 'CANCEL' || event.type === 'FAIL') {
    if (TERMINAL.includes(state.name)) throw new IllegalTransitionError(state.name, event.type, 'the conversation has finished');
    next = event.type === 'CANCEL'
      ? withContext(state, 'cancelled', { outcome: 'cancelled' })
      : withContext(state, 'failed', { error: typeof event.error === 'string' ? event.error.slice(0, 500) : 'The conversation failed.', outcome: 'failed' });
  } else if (event.type === 'RESET') {
    if (!TERMINAL.includes(state.name)) throw new IllegalTransitionError(state.name, 'RESET', 'the conversation has not finished');
    next = initialState(state.context.sessionId);
  } else {
    const handler = TRANSITIONS[state.name] && TRANSITIONS[state.name][event.type];
    if (!handler) throw new IllegalTransitionError(state.name, event.type);
    next = handler(state, event);
  }
  // Last line of defence: whatever the table did, executing is only entered with an approval of exactly this plan.
  if (next.name === 'executing' && state.name !== 'executing') requireApproved(next, event.type);
  return next;
}

/** Whether an event of this type could be accepted in this state (ignoring its payload). */
function canDispatch(stateName, eventType) {
  if (eventType === 'CANCEL' || eventType === 'FAIL') return !TERMINAL.includes(stateName);
  if (eventType === 'RESET') return TERMINAL.includes(stateName);
  return Boolean(TRANSITIONS[stateName] && TRANSITIONS[stateName][eventType]);
}

module.exports = { STATES, TERMINAL, initialState, dispatch, canDispatch, IllegalTransitionError, InvalidEventError };
