import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ApprovalQueue } from './ApprovalQueue.tsx';
import { AuditView } from './AuditView.tsx';
import { Profiles } from './Profiles.tsx';
import { canApprove, describeEnvironments, describeExpiry, describeScopes, riskChips, shortDigest } from './model.ts';
import type { AgentAction, AgentProfile } from './model.ts';

const noop = () => undefined;
const action = (over: Partial<AgentAction> = {}): AgentAction => ({
  actionId: 'act-1', sessionId: 's', profileId: 'p', profileName: 'Claude', status: 'pending', createdAt: 1000, expiresAt: 2000, decidedAt: null, operationId: 'shop.orders.cancel',
  environment: { environmentId: 'env-dev', name: 'Dev', production: false },
  preview: { method: 'POST', url: 'http://127.0.0.1:9/orders/15/cancel', headers: { Accept: 'application/json', Authorization: 'Bearer ••••••••' }, body: null },
  digest: 'a'.repeat(64), risk: { write: true, destructive: true }, requiresEnvironmentName: false, result: null, ...over,
});
const profile = (over: Partial<AgentProfile> = {}): AgentProfile => ({ id: 'p1', name: 'Claude', scopes: { '*': 'read' }, environments: null, maxSteps: 5, ratePerMin: 60, expiresAt: Date.now() + 3600000, ...over });

test('an approval card shows the exact request with the token masked, the environment, the risk and a short digest', () => {
  const html = renderToStaticMarkup(h(ApprovalQueue, { actions: [action()], busy: false, onApprove: noop, onReject: noop }));
  assert.match(html, /POST http:\/\/127\.0\.0\.1:9\/orders\/15\/cancel/);
  assert.match(html, /Authorization: Bearer ••••••••/);
  assert.match(html, /Dev/);
  assert.match(html, /Destructive/);
  assert.match(html, /aaaaaaaa…aaaa/);
  assert.match(html, /Approve and run/);
  assert.match(html, /Reject/);
  assert.doesNotMatch(html, /Bearer [A-Za-z0-9]{10,}/);
});

test('a production action is marked in words, and its approve button needs the environment name typed first', () => {
  const prod = action({ environment: { environmentId: 'env-prod', name: 'Production', production: true }, requiresEnvironmentName: true });
  const html = renderToStaticMarkup(h(ApprovalQueue, { actions: [prod], busy: false, onApprove: noop, onReject: noop }));
  assert.match(html, /Production · production|production/);
  assert.match(html, /Type Production to confirm/);
  assert.match(html, /<button[^>]*disabled=""[^>]*>Approve and run/);
  assert.equal(canApprove(prod, ''), false);
  assert.equal(canApprove(prod, 'production'), false);
  assert.equal(canApprove(prod, 'Production'), true);
  assert.equal(canApprove({ ...prod, status: 'done' }, 'Production'), false);
});

test('decided actions show their outcome and no buttons; an empty queue explains itself', () => {
  const done = action({ status: 'done', result: { status: 200, ok: true, note: '', body: '' } });
  const html = renderToStaticMarkup(h(ApprovalQueue, { actions: [done], busy: false, onApprove: noop, onReject: noop }));
  assert.match(html, /Sent\. Answer 200/);
  assert.doesNotMatch(html, /Approve and run/);
  assert.match(renderToStaticMarkup(h(ApprovalQueue, { actions: [], busy: false, onApprove: noop, onReject: noop })), /Nothing is waiting/);
});

test('risk chips say what the action does', () => {
  assert.deepEqual(riskChips(action({ risk: {} })), ['Read only']);
  assert.deepEqual(riskChips(action({ risk: { write: true } })), ['Changes data']);
  assert.ok(riskChips(action({ risk: { write: true, incompleteContract: true, administration: 'iam' }, environment: { environmentId: 'p', name: 'P', production: true } })).includes('Production'));
});

test('profiles: scopes, environments and expiry are described plainly, and the default is read-only and non-production', () => {
  const services = [{ id: 'shop', name: 'Shop' }];
  assert.equal(describeScopes(profile(), services), 'All services: read only');
  assert.equal(describeScopes(profile({ scopes: { shop: 'write' } }), services), 'Shop: read and write');
  assert.equal(describeEnvironments(profile(), []), 'Non-production environments');
  assert.equal(describeEnvironments(profile({ environments: ['e'] }), [{ environmentId: 'e', name: 'Dev', production: false }]), 'Dev');
  assert.equal(describeEnvironments(profile({ environments: [] }), []), 'No environment');
  assert.equal(describeExpiry(1000, 5000), 'Expired');
  assert.equal(describeExpiry(1000 + 30 * 60000, 1000), 'Ends in 30 min');
  assert.equal(describeExpiry(1000 + 5 * 3600000, 1000), 'Ends in 5 h');
  assert.equal(shortDigest('x'.repeat(64)), 'xxxxxxxx…xxxx');
});

test('the profile list offers Start session, and an open session shows the secret snippet with a warning and a Copy button', () => {
  const p = profile();
  const idle = renderToStaticMarkup(h(Profiles, { profiles: [p], sessions: [], services: [], environments: [], secret: null, now: Date.now(), busy: false, onSave: noop, onRemove: noop, onStart: noop, onEnd: noop, onCopy: noop }));
  assert.match(idle, /Start session/);
  assert.doesNotMatch(idle, /Assistant configuration/);
  const open = renderToStaticMarkup(h(Profiles, { profiles: [p], sessions: [{ sessionId: 's1', profileId: p.id, openedAt: 0, actions: 2, callsLastMinute: 1 }], services: [], environments: [], secret: { sessionId: 's1', snippet: '{"mcpServers":{}}', warning: 'This contains the session secret.' }, now: Date.now(), busy: false, onSave: noop, onRemove: noop, onStart: noop, onEnd: noop, onCopy: noop }));
  assert.match(open, /End session/);
  assert.match(open, /aria-label="Assistant configuration"/);
  assert.match(open, /role="note"[^>]*>This contains the session secret/);
  assert.match(open, /2 actions asked/);
});

test('the audit view says whether the chain is intact, names the broken entry when it is not, and lists entries in a labelled table', () => {
  const entries = [{ seq: 2, at: 1000, type: 'tool', tool: 'invoke', outcome: 'ok' }, { seq: 1, at: 900, type: 'session', event: 'opened' }];
  const ok = renderToStaticMarkup(h(AuditView, { entries, verification: { ok: true, entries: 2, warnings: [] }, onExport: noop }));
  assert.match(ok, /role="status"[^>]*>The audit log is intact\. 2 entries\./);
  assert.match(ok, /<caption class="sr-only">/);
  assert.match(ok, /tool · invoke · ok/);
  const bad = renderToStaticMarkup(h(AuditView, { entries, verification: { ok: false, entries: 2, brokenAt: 2, reason: 'x', warnings: [] }, onExport: noop }));
  assert.match(bad, /role="alert"[^>]*>The audit log was changed after it was written \(entry 2\)/);
  assert.match(renderToStaticMarkup(h(AuditView, { entries: [], verification: null, onExport: noop })), /Nothing has been recorded yet/);
});
