'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { initialState, dispatch, canDispatch, STATES, TERMINAL, IllegalTransitionError, InvalidEventError } = require('../../lib/chat/state');

const D1 = 'a'.repeat(64);
const D2 = 'b'.repeat(64);
const goals = [{ id: 'g1', text: 'list items' }, { id: 'g2', text: 'create an order' }];
const cands = { g1: [{ operationId: 'op.items' }, { operationId: 'op.items2' }], g2: [{ operationId: 'op.order' }] };
const planOf = (digest = D1, missing = [], confirmations = ['s2']) => ({
  digest, environmentId: 'dev', requiredConfirmations: confirmations, missing,
  steps: [{ id: 's1', goalId: 'g1', operationId: 'op.items' }, { id: 's2', goalId: 'g2', operationId: 'op.order' }],
});

function deepFreeze(o) { if (o && typeof o === 'object' && !Object.isFrozen(o)) { Object.freeze(o); Object.values(o).forEach(deepFreeze); } return o; }
function run(state, ...events) { return events.reduce((s, e) => dispatch(s, e), state); }

function toChoice() {
  return run(initialState('sess-0001'), { type: 'USER_MESSAGE', text: 'list items then create an order' }, { type: 'UNDERSTOOD', goals }, { type: 'CANDIDATES_READY', candidates: cands });
}
function toPlanning() { return run(toChoice(), { type: 'CHOOSE', goalId: 'g1', operationId: 'op.items' }, { type: 'CHOOSE', goalId: 'g2', operationId: 'op.order' }); }
function toInputs(missing = []) { return dispatch(toPlanning(), { type: 'PLAN_READY', plan: planOf(D1, missing) }); }
function toApproval() { return dispatch(toInputs(), { type: 'INPUTS_COMPLETE' }); }
function toExecuting() { return dispatch(toApproval(), { type: 'APPROVE', digest: D1, confirmations: ['s2'] }); }

test('the happy path goes through every checkpoint to done', () => {
  let s = initialState('sess-0001');
  const names = [];
  for (const e of [
    { type: 'USER_MESSAGE', text: 'x' }, { type: 'UNDERSTOOD', goals }, { type: 'CANDIDATES_READY', candidates: cands },
    { type: 'CHOOSE', goalId: 'g1', operationId: 'op.items' }, { type: 'CHOOSE', goalId: 'g2', operationId: 'op.order' },
    { type: 'PLAN_READY', plan: planOf() }, { type: 'INPUTS_COMPLETE' }, { type: 'APPROVE', digest: D1, confirmations: ['s2'] },
    { type: 'STEP_OK', stepId: 's1' }, { type: 'STEP_OK', stepId: 's2' }, { type: 'NARRATED' },
  ]) { s = dispatch(s, e); names.push(s.name); }
  assert.deepEqual(names, ['understanding', 'discovering', 'awaiting-choice', 'awaiting-choice', 'planning', 'awaiting-inputs', 'awaiting-approval', 'executing', 'executing', 'narrating', 'done']);
  assert.equal(s.context.outcome, 'completed');
  assert.deepEqual(s.context.results.map((r) => r.status), ['ok', 'ok']);
});

test('only APPROVE leads into executing, and only with the digest of the shown plan', () => {
  const a = toApproval();
  assert.throws(() => dispatch(a, { type: 'APPROVE', digest: D2, confirmations: ['s2'] }), IllegalTransitionError);
  assert.throws(() => dispatch(a, { type: 'APPROVE', confirmations: ['s2'] }), IllegalTransitionError);
  assert.throws(() => dispatch(a, { type: 'APPROVE', digest: D1, confirmations: [] }), /needs its own confirmation/);
  assert.equal(dispatch(a, { type: 'APPROVE', digest: D1, confirmations: ['s2'] }).name, 'executing');
});

test('the checkpoints cannot be skipped', () => {
  const s0 = initialState('sess-0001');
  for (const e of ['UNDERSTOOD', 'CANDIDATES_READY', 'CHOOSE', 'PLAN_READY', 'INPUTS_COMPLETE', 'APPROVE', 'STEP_OK', 'NARRATED']) {
    assert.throws(() => dispatch(s0, { type: e }), (err) => err instanceof IllegalTransitionError || err instanceof InvalidEventError, e);
  }
  assert.throws(() => dispatch(toChoice(), { type: 'PLAN_READY', plan: planOf() }), IllegalTransitionError);
  assert.throws(() => dispatch(toPlanning(), { type: 'APPROVE', digest: D1, confirmations: [] }), IllegalTransitionError);
  assert.throws(() => dispatch(toInputs(), { type: 'APPROVE', digest: D1, confirmations: ['s2'] }), IllegalTransitionError);
});

test('inputs cannot be completed while any are missing, and approval is refused too', () => {
  const s = toInputs([{ stepId: 's1', field: 'customerId' }]);
  assert.equal(s.context.missing.length, 1);
  assert.throws(() => dispatch(s, { type: 'INPUTS_COMPLETE' }), /still missing/);
  const filled = dispatch(s, { type: 'INPUTS_UPDATED', plan: planOf(D2, []) });
  assert.equal(dispatch(filled, { type: 'INPUTS_COMPLETE' }).name, 'awaiting-approval');
});

test('editing inputs after the plan was shown clears the approval, and the old digest no longer works', () => {
  const edited = dispatch(toApproval(), { type: 'EDIT_INPUTS', plan: planOf(D2) });
  assert.equal(edited.name, 'awaiting-inputs');
  assert.equal(edited.context.approval, null);
  const again = dispatch(edited, { type: 'INPUTS_COMPLETE' });
  assert.throws(() => dispatch(again, { type: 'APPROVE', digest: D1, confirmations: ['s2'] }), IllegalTransitionError);
  assert.equal(dispatch(again, { type: 'APPROVE', digest: D2, confirmations: ['s2'] }).name, 'executing');
});

test('changing a choice drops the plan and the approval', () => {
  const s = dispatch(toApproval(), { type: 'CHANGE_CHOICE', goalId: 'g1' });
  assert.equal(s.name, 'awaiting-choice');
  assert.equal(s.context.plan, null);
  assert.equal(s.context.approval, null);
  assert.equal(s.context.goals[0].chosen, '');
  assert.equal(s.context.goals[1].chosen, 'op.order');
});

test('a plan must use exactly the APIs the user chose, with one step per goal', () => {
  const bad = planOf();
  bad.steps[0].operationId = 'op.items2';
  assert.throws(() => dispatch(toPlanning(), { type: 'PLAN_READY', plan: bad }), /not the one chosen/);
  const short = planOf(D1, [], []);
  short.steps.pop();
  assert.throws(() => dispatch(toPlanning(), { type: 'PLAN_READY', plan: short }), /one step for each goal/);
  assert.throws(() => dispatch(toPlanning(), { type: 'PLAN_READY', plan: { ...planOf(), digest: 'nope' } }), InvalidEventError);
  assert.throws(() => dispatch(toPlanning(), { type: 'PLAN_READY', plan: planOf(D1, [], ['ghost']) }), /unknown step/);
});

test('a choice must be one of the offered candidates', () => {
  assert.throws(() => dispatch(toChoice(), { type: 'CHOOSE', goalId: 'g1', operationId: 'op.other' }), /was not offered/);
  assert.throws(() => dispatch(toChoice(), { type: 'CHOOSE', goalId: 'zz', operationId: 'op.items' }), /unknown goal/);
});

test('steps run in order, and a result for the wrong step is refused', () => {
  const e = toExecuting();
  assert.throws(() => dispatch(e, { type: 'STEP_OK', stepId: 's2' }), /not the current step/);
  const after = dispatch(e, { type: 'STEP_OK', stepId: 's1', summary: 'ok' });
  assert.equal(after.name, 'executing');
  assert.equal(after.context.stepIndex, 1);
});

test('a failed step stops the run; retry resumes, skip moves on, abort finishes', () => {
  const failed = dispatch(toExecuting(), { type: 'STEP_FAILED', stepId: 's1', error: 'HTTP 500' });
  assert.equal(failed.name, 'step-failed');
  assert.equal(failed.context.error, 'HTTP 500');
  const retried = dispatch(failed, { type: 'RETRY' });
  assert.equal(retried.name, 'executing');
  assert.equal(retried.context.stepIndex, 0);
  assert.equal(retried.context.results.length, 0);
  const skipped = dispatch(failed, { type: 'SKIP' });
  assert.equal(skipped.name, 'executing');
  assert.equal(skipped.context.stepIndex, 1);
  assert.equal(skipped.context.results[0].status, 'skipped');
  const end = run(skipped, { type: 'STEP_OK', stepId: 's2' }, { type: 'NARRATION_SKIPPED' });
  assert.equal(end.context.outcome, 'completed-with-skips');
  assert.equal(dispatch(failed, { type: 'ABORT' }).context.outcome, 'aborted');
});

test('editing after a failure needs a fresh approval and resumes where it stopped', () => {
  const run1 = run(toExecuting(), { type: 'STEP_OK', stepId: 's1' }, { type: 'STEP_FAILED', stepId: 's2', error: 'HTTP 400' });
  const edited = dispatch(run1, { type: 'EDIT' });
  assert.equal(edited.name, 'awaiting-inputs');
  assert.equal(edited.context.approval, null);
  assert.equal(edited.context.resumeFrom, 1);
  const again = run(edited, { type: 'INPUTS_UPDATED', plan: planOf(D2) }, { type: 'INPUTS_COMPLETE' });
  assert.throws(() => dispatch(again, { type: 'APPROVE', digest: D1, confirmations: ['s2'] }), IllegalTransitionError);
  const resumed = dispatch(again, { type: 'APPROVE', digest: D2, confirmations: ['s2'] });
  assert.equal(resumed.name, 'executing');
  assert.equal(resumed.context.stepIndex, 1);
});

test('clarifying questions loop back to understanding; no candidates asks the user', () => {
  let s = run(initialState('sess-0001'), { type: 'USER_MESSAGE', text: 'do it' }, { type: 'NEEDS_INFO', question: 'Which service?' });
  assert.equal(s.name, 'clarifying');
  s = dispatch(s, { type: 'USER_ANSWER', text: 'shop-service' });
  assert.equal(s.name, 'understanding');
  assert.match(s.context.text, /do it\nshop-service/);
  s = run(s, { type: 'UNDERSTOOD', goals: [goals[0]] }, { type: 'NO_CANDIDATES', question: 'Nothing matched.' });
  assert.equal(s.name, 'clarifying');
});

test('cancel works from any live state, nothing leaves a finished one except reset', () => {
  for (const name of STATES) {
    if (TERMINAL.includes(name)) assert.equal(canDispatch(name, 'CANCEL'), false, name);
    else assert.equal(canDispatch(name, 'CANCEL'), true, name);
  }
  const c = dispatch(toExecuting(), { type: 'CANCEL' });
  assert.equal(c.name, 'cancelled');
  assert.throws(() => dispatch(c, { type: 'USER_MESSAGE', text: 'again' }), IllegalTransitionError);
  assert.throws(() => dispatch(c, { type: 'APPROVE', digest: D1, confirmations: ['s2'] }), IllegalTransitionError);
  assert.equal(dispatch(c, { type: 'RESET' }).name, 'idle');
  assert.throws(() => dispatch(toChoice(), { type: 'RESET' }), IllegalTransitionError);
  assert.equal(dispatch(toChoice(), { type: 'FAIL', error: 'model unreachable' }).name, 'failed');
});

test('dispatch never changes its input', () => {
  const s = deepFreeze(toApproval());
  const e = deepFreeze({ type: 'APPROVE', digest: D1, confirmations: ['s2'] });
  const next = dispatch(s, e);
  assert.equal(s.name, 'awaiting-approval');
  assert.equal(next.name, 'executing');
  assert.notEqual(next.context, s.context);
});

test('a malformed event or state is rejected with a clear error', () => {
  assert.throws(() => dispatch(initialState('sess-0001'), null), InvalidEventError);
  assert.throws(() => dispatch(initialState('sess-0001'), { type: 'USER_MESSAGE', text: '   ' }), InvalidEventError);
  assert.throws(() => dispatch(initialState('sess-0001'), { type: 'USER_MESSAGE', text: 'x'.repeat(4001) }), InvalidEventError);
  assert.throws(() => dispatch({ name: 'bogus', context: {} }, { type: 'CANCEL' }), TypeError);
  assert.throws(() => dispatch(initialState('sess-0001'), { type: 'NOPE' }), (err) => err.code === 'E_ILLEGAL_TRANSITION');
  const dup = run(initialState('sess-0001'), { type: 'USER_MESSAGE', text: 'x' });
  assert.throws(() => dispatch(dup, { type: 'UNDERSTOOD', goals: [goals[0], goals[0]] }), /used twice/);
  assert.throws(() => dispatch(dup, { type: 'UNDERSTOOD', goals: [] }), InvalidEventError);
});

// --- Fuzz: executing is never reached without an approval of the current plan -----------------------------------------------------

function rng(seed) { let x = seed >>> 0; return () => { x = (Math.imul(x, 1664525) + 1013904223) >>> 0; return x / 4294967296; }; }

function candidateEvents(rand, st) {
  const digest = rand() < 0.5 ? D1 : D2;
  const gid = rand() < 0.5 ? 'g1' : 'g2';
  const offered = (st.context.goals.find((g) => g.id === gid) || { candidates: [] }).candidates;
  const op = rand() < 0.85 && offered.length ? offered[Math.floor(rand() * offered.length)] : 'op.other';
  const plan = planOf(digest, rand() < 0.2 ? [{ stepId: 's1', field: 'customerId' }] : [], rand() < 0.5 ? ['s2'] : []);
  // Usually plan with the APIs actually chosen, so runs get deep; sometimes not, which must be refused.
  if (rand() < 0.9) plan.steps = plan.steps.map((step) => ({ ...step, operationId: (st.context.goals.find((g) => g.id === step.goalId) || {}).chosen || step.operationId }));
  return [
    { type: 'USER_MESSAGE', text: 'hello' }, { type: 'UNDERSTOOD', goals }, { type: 'NEEDS_INFO', question: 'which?' }, { type: 'USER_ANSWER', text: 'this one' },
    { type: 'CANDIDATES_READY', candidates: cands }, { type: 'NO_CANDIDATES', question: 'none' },
    { type: 'CHOOSE', goalId: gid, operationId: op }, { type: 'REFINE', goalId: gid, text: 'more precisely' }, { type: 'CHANGE_CHOICE', goalId: gid },
    { type: 'PLAN_READY', plan }, { type: 'PLAN_FAILED', error: 'bad' }, { type: 'INPUTS_UPDATED', plan }, { type: 'INPUTS_COMPLETE' }, { type: 'EDIT_INPUTS', plan },
    { type: 'APPROVE', digest: st.context.plan && rand() < 0.75 ? st.context.plan.digest : digest, confirmations: rand() < 0.75 ? ['s2'] : [] }, { type: 'STEP_OK', stepId: rand() < 0.5 ? 's1' : 's2' }, { type: 'STEP_FAILED', stepId: rand() < 0.5 ? 's1' : 's2', error: 'x' },
    { type: 'RETRY' }, { type: 'SKIP' }, { type: 'EDIT' }, { type: 'ABORT' }, { type: 'NARRATED' }, { type: 'NARRATION_SKIPPED' },
    { type: 'CANCEL' }, { type: 'FAIL', error: 'x' }, { type: 'RESET' },
  ];
}

test('fuzz: executing is only ever entered through APPROVE of exactly the plan that is current', () => {
  let entered = 0, transitions = 0;
  for (let seed = 1; seed <= 300; seed += 1) {
    const rand = rng(seed);
    let s = initialState('sess-fuzz-01');
    let lastApprove = null;
    for (let i = 0; i < 80; i += 1) {
      const all = candidateEvents(rand, s);
      // Mostly pick events the table knows in this state, so the run gets deep; the rest are arbitrary and should be refused.
      const known = all.filter((x) => canDispatch(s.name, x.type) && x.type !== 'CANCEL' && x.type !== 'FAIL' && x.type !== 'RESET');
      const events = rand() < 0.9 && known.length > 0 ? known.filter((x) => !['EDIT_INPUTS', 'CHANGE_CHOICE', 'REFINE', 'PLAN_FAILED', 'ABORT', 'NO_CANDIDATES', 'NEEDS_INFO'].includes(x.type) || rand() < 0.25) : all;
      const e = events[Math.floor(rand() * events.length)];
      let next;
      try { next = dispatch(s, e); } catch (err) { assert.ok(err instanceof IllegalTransitionError || err instanceof InvalidEventError, `unexpected error ${err}`); continue; }
      transitions += 1;
      if (next.name === 'executing' && s.name !== 'executing') {
        entered += 1;
        assert.equal(e.type === 'APPROVE' || e.type === 'RETRY' || e.type === 'SKIP', true, `entered executing through ${e.type}`);
        assert.ok(next.context.approval, 'no approval recorded');
        assert.equal(next.context.approval.digest, next.context.plan.digest, 'approval is for a different plan');
        if (e.type === 'APPROVE') lastApprove = e.digest;
        assert.equal(lastApprove, next.context.plan.digest, 'approval digest does not match the plan being run');
        for (const stepId of next.context.plan.requiredConfirmations) assert.ok(next.context.approval.confirmations.includes(stepId), `step ${stepId} ran without its confirmation`);
        assert.equal(next.context.missing.length, 0, 'ran with missing inputs');
      }
      if (['awaiting-inputs', 'awaiting-choice', 'planning', 'idle', 'understanding'].includes(next.name)) assert.equal(next.context.approval, null, `approval survived into ${next.name}`);
      if (next.name === 'idle' || next.name === 'understanding') lastApprove = null;
      s = next;
    }
  }
  assert.ok(transitions > 2000, `only ${transitions} transitions were exercised`);
  assert.ok(entered > 20, `only ${entered} entries into executing were exercised`);
});

test('a scripted conversation with a fake model reaches awaiting-approval but never executing on its own', () => {
  // The orchestrator turns model output into events; the model has no way to emit APPROVE.
  const fakeModel = { understand: () => goals, discover: () => cands, plan: () => planOf() };
  let s = dispatch(initialState('sess-0001'), { type: 'USER_MESSAGE', text: 'list items then create an order' });
  s = dispatch(s, { type: 'UNDERSTOOD', goals: fakeModel.understand() });
  s = dispatch(s, { type: 'CANDIDATES_READY', candidates: fakeModel.discover() });
  s = dispatch(s, { type: 'CHOOSE', goalId: 'g1', operationId: 'op.items' });
  s = dispatch(s, { type: 'CHOOSE', goalId: 'g2', operationId: 'op.order' });
  s = dispatch(s, { type: 'PLAN_READY', plan: fakeModel.plan() });
  s = dispatch(s, { type: 'INPUTS_COMPLETE' });
  assert.equal(s.name, 'awaiting-approval');
  for (const e of [{ type: 'STEP_OK', stepId: 's1' }, { type: 'RETRY' }, { type: 'SKIP' }, { type: 'NARRATED' }, { type: 'INPUTS_COMPLETE' }]) {
    assert.throws(() => dispatch(s, e), IllegalTransitionError, e.type);
  }
  assert.equal(canDispatch('awaiting-approval', 'APPROVE'), true);
  assert.equal(canDispatch('awaiting-inputs', 'APPROVE'), false);
  assert.equal(canDispatch('planning', 'APPROVE'), false);
});
