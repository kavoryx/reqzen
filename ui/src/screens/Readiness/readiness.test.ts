import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ReadinessDialog } from './index.tsx';
import { checkRows, findOperation, formatScore, gradeClass, hasFixable, originLabel, safeFileName } from './model.ts';
import type { OperationScore, ReadinessReport } from './model.ts';

const op = (over: Partial<OperationScore> = {}): OperationScore => ({
  id: 'r1', method: 'GET', path: '/items', serviceName: 'Shop', score: 41.5, grade: 'Not ready',
  checks: {
    description: { label: 'Description', weight: 25, score: 0.4, findings: [{ code: 'description-short', message: 'The description is short.' }], fixable: true },
    parameters: { label: 'Parameter docs', weight: 20, score: null, findings: [], fixable: true },
    errors: { label: 'Error docs', weight: 15, score: 0, findings: [], fixable: false },
    auth: { label: 'Auth declared', weight: 5, score: 1, findings: [], fixable: false },
  }, ...over,
});
const report = (): ReadinessReport => ({ overall: 41.5, grade: 'Not ready', operationCount: 1, services: [{ serviceName: 'Shop', score: 41.5, grade: 'Not ready', count: 1, operations: [op()] }], worst: [{ id: 'r1', method: 'GET', path: '/items', serviceName: 'Shop', score: 41.5, grade: 'Not ready', topFinding: 'The description is short.' }] });

test('grades are words and classes, and scores print without noise', () => {
  assert.equal(gradeClass('Ready'), 'ready');
  assert.equal(gradeClass('Needs work'), 'work');
  assert.equal(gradeClass('Not ready'), 'not-ready');
  assert.equal(formatScore(64), '64');
  assert.equal(formatScore(64.12), '64.1');
});

test('a suggestion is never called reviewed until it is accepted', () => {
  assert.equal(originLabel({ aiGenerated: true, accepted: false }), 'AI-generated, not applied');
  assert.equal(originLabel({ aiGenerated: false, accepted: false }), 'Suggested wording from the contract, not applied');
  assert.equal(originLabel({ aiGenerated: true, accepted: true }), 'AI-written, accepted by you');
});

test('check rows skip what does not apply, run heaviest first, and say what needs a person', () => {
  const rows = checkRows(op());
  assert.deepEqual(rows.map((r) => r.key), ['description', 'errors', 'auth']);
  assert.equal(rows[0].percent, 40);
  assert.equal(rows[1].fixable, false);
  assert.equal(hasFixable(op()), true);
  assert.equal(hasFixable(op({ checks: { errors: op().checks.errors } })), false);
});

test('an operation is found inside a report, and file names are made safe', () => {
  assert.equal(findOperation(report(), 'r1')?.path, '/items');
  assert.equal(findOperation(report(), 'nope'), null);
  assert.equal(findOperation(null, 'r1'), null);
  assert.equal(safeFileName('../../etc/passwd'), '.._.._etc_passwd');
  assert.doesNotMatch(safeFileName('a/b\\c:d.txt'), /[/\\:]/);
  assert.equal(safeFileName(''), 'export.txt');
});

test('the screen renders as a dialog with a loading state before the scores arrive', () => {
  const html = renderToStaticMarkup(h(ReadinessDialog, { onClose: () => undefined, onNotify: () => undefined }));
  assert.match(html, /role="dialog"/);
  assert.match(html, /Agent readiness/);
  assert.match(html, /Loading…/);
});
