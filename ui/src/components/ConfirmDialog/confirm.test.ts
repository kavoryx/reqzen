import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { buttonOrder, confirmFacts, confirmProblem, confirmVariant, defaultButton } from './model.ts';
import type { ConfirmRequest } from './model.ts';
import { discardGuidance, insecureRequest, insecureTokenRequest } from '../../lib/confirmations.ts';

const base: ConfirmRequest = { title: 'Delete this thing?', what: 'The thing.', consequence: 'It is gone.', confirmLabel: 'Delete thing' };

test('Windows puts the confirming button first; macOS and Linux put Cancel first', () => {
  assert.deepEqual(buttonOrder('win'), ['confirm', 'cancel']);
  assert.deepEqual(buttonOrder('mac'), ['cancel', 'confirm']);
  assert.deepEqual(buttonOrder('linux'), ['cancel', 'confirm']);
});

test('Cancel is the default button for every tone, and destructive/production use the danger style', () => {
  for (const tone of ['caution', 'destructive', 'production'] as const) assert.equal(defaultButton(tone), 'cancel');
  assert.equal(confirmVariant('caution'), 'primary');
  assert.equal(confirmVariant('destructive'), 'danger');
  assert.equal(confirmVariant('production'), 'danger');
});

test('the what / where / environment template is listed in order and skips empty parts', () => {
  const facts = confirmFacts({ ...base, where: 'This computer', environment: 'staging' });
  assert.deepEqual(facts.map((f) => f.label), ['What', 'Where', 'Environment']);
  assert.deepEqual(confirmFacts(base).map((f) => f.label), ['What']);
});

test('a request must be a question, say what and what happens, and use a specific label', () => {
  assert.equal(confirmProblem(base), '');
  assert.notEqual(confirmProblem({ ...base, title: 'Delete this thing' }), '');
  assert.notEqual(confirmProblem({ ...base, what: '' }), '');
  assert.notEqual(confirmProblem({ ...base, consequence: '' }), '');
  for (const label of ['OK', 'Yes', 'No', 'Continue', 'Confirm']) assert.notEqual(confirmProblem({ ...base, confirmLabel: label }), '');
  assert.notEqual(confirmProblem({ ...base, tone: 'production' }), '', 'production needs an environment');
  assert.equal(confirmProblem({ ...base, tone: 'production', environment: 'prod' }), '');
});

test('every shared confirmation builder follows the template', () => {
  for (const req of [insecureTokenRequest('http://a.test'), insecureTokenRequest(undefined), insecureRequest('http://a.test'), insecureRequest('http://a.test', 'staging'), discardGuidance()]) {
    assert.equal(confirmProblem(req), '', req.title);
  }
});

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (['.ts', '.tsx'].includes(extname(p)) && !p.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

test('no screen uses window.confirm, and every confirmAction call has a title that is a question', () => {
  const root = join(process.cwd(), 'ui', 'src');
  for (const file of walk(root)) {
    const text = readFileSync(file, 'utf8');
    assert.ok(!/window\.confirm\(/.test(text), `${file} uses window.confirm`);
    for (const m of text.matchAll(/title: '([^']*)'/g)) {
      if (/confirmAction\(\{\s*title: '[^']*'/.test(text.slice(Math.max(0, m.index! - 20), m.index! + m[0].length))) assert.ok(m[1].endsWith('?'), `${file}: ${m[1]}`);
    }
  }
});
