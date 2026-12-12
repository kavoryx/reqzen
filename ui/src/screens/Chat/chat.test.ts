import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MessageLog } from './Message.tsx';
import { CandidateCards } from './CandidateCards.tsx';
import { InputsForm } from './InputsForm.tsx';
import { ApprovalCard } from './ApprovalCard.tsx';
import { RunTimeline } from './RunTimeline.tsx';
import { FlowsPanel } from './FlowsPanel.tsx';
import { FlowSave } from './FlowSave.tsx';
import type { ChatCard } from './types.ts';

const noop = () => undefined;
const digest = 'a1b2c3d4'.repeat(8);

test('messages are a polite live log and are rendered as text, never as HTML', () => {
  const html = renderToStaticMarkup(h(MessageLog, { messages: [
    { id: 'm1', role: 'user', kind: 'text', text: '<img src=x onerror=alert(1)> list orders', at: 1 },
    { id: 'm2', role: 'agent', kind: 'text', text: '**bold** [link](javascript:alert(1))', at: 2 },
  ] }));
  assert.match(html, /role="log"/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/);
  assert.doesNotMatch(html, /<img/);
  assert.doesNotMatch(html, /<a /);
  assert.match(html, /\*\*bold\*\*/);
});

test('candidate cards: a labelled list per goal, score and reasons as text, warnings with a word, a Choose button for each', () => {
  const html = renderToStaticMarkup(h(CandidateCards, { busy: false, error: '', onChoose: noop, onChange: noop, goals: [{ id: 'g1', text: 'cancel the order', chosen: '', candidates: [
    { operationId: 'shop.orders.cancel', label: 'Cancel an order', method: 'POST', path: '/orders/{orderId}/cancel', service: 'shop', score: 0.91, scorePct: 91, why: ['path contains "cancel"'], warnings: ['changes data (POST)'] },
    { operationId: 'shop.orders.get', label: 'Get an order', method: 'GET', path: '/orders/{orderId}', service: 'shop', score: 0.4, scorePct: 40, why: [], warnings: [] },
  ] }] }));
  assert.match(html, /role="radiogroup" aria-label="APIs for: cancel the order"/);
  assert.match(html, /91% match/);
  assert.match(html, /aria-label="Match score 91 percent"/);
  assert.match(html, /Best match/);
  assert.match(html, /Warning: changes data \(POST\)/);
  assert.match(html, /aria-label="Choose POST \/orders\/\{orderId\}\/cancel for cancel the order"/);
  assert.equal((html.match(/type="radio"/g) || []).length, 2);
  assert.match(html, /data-chat-focus/);
});

test('a chosen goal shows what was chosen and a way to change it', () => {
  const html = renderToStaticMarkup(h(CandidateCards, { busy: false, error: 'Try again', onChoose: noop, onChange: noop, goals: [{ id: 'g1', text: 'x', chosen: 'shop.orders.list', candidates: [] }] }));
  assert.match(html, /Chosen: <code>shop\.orders\.list<\/code>/);
  assert.match(html, />Change</);
  assert.match(html, /role="alert"[^>]*>Try again/);
});

const inputsCard: Extract<ChatCard, { type: 'inputs' }> = {
  type: 'inputs', environmentId: 'env-dev', productionOptIn: false, problems: [], missing: [{ stepId: 's2', field: 'orderId', reason: 'proposed value not confirmed' }],
  environments: [{ environmentId: 'env-dev', name: 'Dev', production: false }, { environmentId: 'env-prod', name: 'Prod', production: true }],
  steps: [{ id: 's2', goalId: 'g2', operationId: 'shop.orders.cancel', label: 'Cancel an order', method: 'POST', path: '/orders/{orderId}/cancel', inputs: [
    { name: 'orderId', in: 'path', required: true, type: 'string', enum: null, source: 'proposed', value: '', expr: '{{steps.s1.response.body[0].id}}', from: 's1', why: [], confirmed: false },
    { name: 'reason', in: 'body', required: false, type: 'string', enum: ['duplicate', 'fraud'], source: 'missing', value: '', expr: '', from: '', why: [], confirmed: false },
  ] }],
};

test('inputs form: each value says where it came from, a suggested value must be confirmed, production is labelled', () => {
  const html = renderToStaticMarkup(h(InputsForm, { card: inputsCard, busy: false, onSet: noop, onConfirm: noop, onEnvironment: noop }));
  assert.match(html, /Suggested – confirm/);
  assert.match(html, /from s1: steps\.s1\.response\.body\[0\]\.id/);
  assert.match(html, />Use this</);
  assert.match(html, /\(required\)/);
  assert.match(html, /<option value="duplicate">duplicate<\/option>/);
  assert.match(html, /Prod \(production\)/);
  assert.match(html, /1 input still need a value or a confirmation/);
  assert.match(html, /aria-label="Environment for this plan"/);
});

const approval = (over: Partial<Extract<ChatCard, { type: 'approval' }>> = {}): Extract<ChatCard, { type: 'approval' }> => ({
  type: 'approval', digest, digestShort: 'a1b2c3d4…c3d4', environment: { environmentId: 'env-dev', name: 'Dev', production: false }, requiredConfirmations: ['s2'], writeCount: 1, destructiveCount: 1,
  blocked: [], reasons: [], productionOptIn: false, defaultFocus: 'cancel', typeEnvironmentName: false, useAccessToken: false, expiresInMs: 600000,
  steps: [
    { id: 's1', operationId: 'shop.orders.list', write: false, destructive: false, needsConfirmation: false, dryRun: false, reasons: [], request: { method: 'GET', url: 'https://dev.example/orders', headers: { Accept: 'application/json' }, body: null, bound: [] } },
    { id: 's2', operationId: 'shop.orders.cancel', write: true, destructive: true, needsConfirmation: true, dryRun: true, reasons: ['Destructive: cancels data'], request: { method: 'POST', url: 'https://dev.example/orders/{orderId}/cancel', headers: { Accept: 'application/json', Authorization: 'Bearer ••••••••' }, body: null, bound: [{ name: 'orderId', expr: '{{x}}', from: 's1', confirmed: true }] } },
  ], ...over,
});

test('approval card: exact requests first, digest, environment, risk words, the token masked, and Approve disabled until the step is confirmed', () => {
  const html = renderToStaticMarkup(h(ApprovalCard, { card: approval(), busy: false, tokenAvailable: false, onApprove: noop, onCancel: noop, onAllowProduction: noop }));
  assert.match(html, /role="dialog"[^>]*aria-labelledby="chat-approval-title"/);
  assert.match(html, /GET<\/span> <code>https:\/\/dev\.example\/orders<\/code>/);
  assert.match(html, /POST<\/span> <code>https:\/\/dev\.example\/orders\/\{orderId\}\/cancel<\/code>/);
  assert.match(html, /Bearer ••••••••/);
  assert.match(html, /1 step changes data \(1 destructive\)\./);
  assert.match(html, /Plan digest <code title="a1b2c3d4[a-f0-9]*">a1b2c3d4…c3d4<\/code>/);
  assert.match(html, /I confirm step s2 \(destructive\)/);
  assert.match(html, /Destructive: cancels data/);
  assert.match(html, /<button[^>]*class="button button-primary"[^>]*disabled=""[^>]*>Approve &amp; run/);
  assert.match(html, /To approve, tick each step that changes data\./);
  assert.ok(html.indexOf('Cancel</button>') < html.indexOf('Approve &amp; run'), 'Cancel comes before Approve so it is the safe default');
});

test('approval card: a read-only plan can be approved at once; production asks for the name; a blocked plan lists why and cannot be approved', () => {
  const read = renderToStaticMarkup(h(ApprovalCard, { card: approval({ requiredConfirmations: [], writeCount: 0, destructiveCount: 0, defaultFocus: 'approve', steps: approval().steps.slice(0, 1) }), busy: false, tokenAvailable: false, onApprove: noop, onCancel: noop, onAllowProduction: noop }));
  assert.match(read, /Reads only\./);
  assert.doesNotMatch(read, /<button[^>]*class="button button-primary"[^>]*disabled/);
  const prod = renderToStaticMarkup(h(ApprovalCard, { card: approval({ environment: { environmentId: 'env-prod', name: 'Production', production: true }, typeEnvironmentName: true }), busy: false, tokenAvailable: true, onApprove: noop, onCancel: noop, onAllowProduction: noop }));
  assert.match(prod, /env-production/);
  assert.match(prod, /Production \(production\)/);
  assert.match(prod, /Type <strong>Production<\/strong> to confirm/);
  assert.match(prod, /Send the current access token/);
  assert.match(prod, /tick each step that changes data and type the environment name/);
  const blocked = renderToStaticMarkup(h(ApprovalCard, { card: approval({ blocked: ['Production is blocked for this plan.'] }), busy: false, tokenAvailable: false, onApprove: noop, onCancel: noop, onAllowProduction: noop }));
  assert.match(blocked, /role="alert"[^>]*><li>Production is blocked for this plan\./);
  const blockedProd = renderToStaticMarkup(h(ApprovalCard, { card: approval({ blocked: ['Production needs opt-in.'], environment: { environmentId: 'env-prod', name: 'Production', production: true }, typeEnvironmentName: true }), busy: false, tokenAvailable: false, onApprove: noop, onCancel: noop, onAllowProduction: noop }));
  assert.match(blockedProd, />Allow this plan to run in production</);
  const inputsProd = renderToStaticMarkup(h(InputsForm, { card: { ...inputsCard, environmentId: 'env-prod' }, busy: false, onSet: noop, onConfirm: noop, onEnvironment: noop }));
  assert.match(inputsProd, /Allow this plan to run in production/);
  assert.match(blocked, /<button[^>]*class="button button-primary"[^>]*disabled=""/);
});

test('run timeline: status in words, Open in Request Builder only for steps that ran, the summary and the close button when finished', () => {
  const steps = [{ id: 's1', operationId: 'shop.orders.list', status: 'ok' as const, httpStatus: 200, resultClass: 'success', stored: true }, { id: 's2', operationId: 'shop.orders.cancel', status: 'pending' as const, httpStatus: null, resultClass: '', stored: false }];
  const running = renderToStaticMarkup(h(RunTimeline, { steps, stateName: 'executing', error: '', busy: false, onOpen: noop, onClose: noop }));
  assert.match(running, />Running</);
  assert.match(running, /Done · HTTP 200/);
  assert.match(running, /Waiting/);
  assert.equal((running.match(/>Open in Request Builder</g) || []).length, 1, 'only step s1 has stored results to open');
  assert.match(running, /aria-label="Open step s1 in the Request Builder"/);
  assert.doesNotMatch(running, />New request</);
  const failed = renderToStaticMarkup(h(RunTimeline, { steps: [{ ...steps[0], status: 'failed' as const, httpStatus: 500 }], stateName: 'step-failed', error: 'HTTP 500', busy: false, onOpen: noop, onClose: noop }));
  assert.match(failed, /Stopped/);
  assert.match(failed, /role="alert">HTTP 500/);
  assert.match(failed, />Close</);
  const done = renderToStaticMarkup(h(RunTimeline, { steps, stateName: 'done', error: '', result: { text: 'All steps finished.', usedModel: false, note: 'no model' }, busy: false, onOpen: noop, onClose: noop }));
  assert.match(done, /All steps finished\. \(no model\)/);
  assert.match(done, />New request</);
});

test('flows: the list offers Run, Rename and Delete with names that say which flow; an empty list explains how to make one', () => {
  const html = renderToStaticMarkup(h(FlowsPanel, { busy: false, error: '', onRun: noop, onRename: noop, onDelete: noop, onClose: noop, flows: [
    { id: 'f1', name: 'Cancel first order', steps: 2, parameters: [], updatedAt: 1 },
    { id: 'f2', name: 'Look up', steps: 1, parameters: [{ name: 'orderId', label: 'Order', default: '15' }], updatedAt: 2 },
  ] }));
  assert.match(html, /aria-labelledby="chat-flows-title"/);
  assert.match(html, /<strong>Cancel first order<\/strong>/);
  assert.match(html, /2 steps/);
  assert.match(html, /1 step</);
  assert.match(html, /aria-label="Run flow Cancel first order"/);
  assert.match(html, /aria-label="Rename flow Look up"/);
  assert.match(html, /aria-label="Delete flow Look up"/);
  const empty = renderToStaticMarkup(h(FlowsPanel, { busy: false, error: 'Nope', onRun: noop, onRename: noop, onDelete: noop, onClose: noop, flows: [] }));
  assert.match(empty, /No flows yet\. After an approved run, choose “Save as flow”\./);
  assert.match(empty, /role="alert">Nope/);
});

test('flows: Save as flow is a button first, and the timeline offers it only for an approved run', () => {
  assert.match(renderToStaticMarkup(h(FlowSave, { inputs: [], busy: false, error: '', onSave: noop })), />Save as flow</);
  const steps = [{ id: 's1', operationId: 'shop.orders.list', status: 'ok' as const, httpStatus: 200, resultClass: 'success', stored: true }];
  const can = renderToStaticMarkup(h(RunTimeline, { steps, stateName: 'done', error: '', busy: false, onOpen: noop, onClose: noop, flow: { can: true, inputs: [], error: '', onSave: noop } }));
  assert.match(can, />Save as flow</);
  const cannot = renderToStaticMarkup(h(RunTimeline, { steps, stateName: 'done', error: '', busy: false, onOpen: noop, onClose: noop, flow: { can: false, inputs: [], error: '', onSave: noop } }));
  assert.doesNotMatch(cannot, /Save as flow/);
  const running = renderToStaticMarkup(h(RunTimeline, { steps, stateName: 'executing', error: '', busy: false, onOpen: noop, onClose: noop, flow: { can: true, inputs: [], error: '', onSave: noop } }));
  assert.doesNotMatch(running, /Save as flow/, 'not while it is still running');
});
