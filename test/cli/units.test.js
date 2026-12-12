'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { parse, parseVars, UsageError } = require('../../cli/args');
const { parseCsv } = require('../../cli/csv');
const policy = require('../../cli/policy');
const { createRedactor } = require('../../cli/redact');
const { esc } = require('../../cli/output/junit');
const { render } = require('../../cli/output');

test('args: positional, --name value, --name=value, repeatable --var, and unknown or incomplete options are refused', () => {
  const a = parse(['run', 'f.json', '--env', 'Dev', '--format=json', '--var', 'a=1', '--var', 'b=2', '--allow-write']);
  assert.equal(a.command, 'run');
  assert.deepEqual(a.positional, ['f.json']);
  assert.equal(a.flags.env, 'Dev'); assert.equal(a.flags.format, 'json'); assert.equal(a.flags['allow-write'], true);
  assert.deepEqual(parseVars(a.flags.var), { a: '1', b: '2' });
  assert.throws(() => parse(['run', '--wat']), UsageError);
  assert.throws(() => parse(['run', '--env']), /needs a value/);
  assert.throws(() => parse(['run', '--env', '--format', 'json']), /needs a value/);
  assert.throws(() => parse(['run', '--allow-write=yes']), /does not take a value/);
  assert.throws(() => parseVars(['1bad=1']), /name=value/);
  assert.deepEqual(parse(['x', '--', '--env']).positional, ['--env']);
});

test('csv: quotes, doubled quotes, newlines in quotes, CRLF, BOM, and the limits', () => {
  assert.deepEqual(parseCsv('﻿a,b\r\n1,"x, y"\r\n"he said ""hi""","line\none"\n'), [{ a: '1', b: 'x, y' }, { a: 'he said "hi"', b: 'line\none' }]);
  assert.deepEqual(parseCsv('a,b\n1\n'), [{ a: '1', b: '' }]);
  assert.throws(() => parseCsv(''), /empty/);
  assert.throws(() => parseCsv('a b\n1'), /parameter names/);
  assert.throws(() => parseCsv('a,a\n1,2'), /repeats/);
  assert.throws(() => parseCsv('a\n"x'), /not closed/);
  assert.throws(() => parseCsv('a\n1,2'), /more values/);
  assert.throws(() => parseCsv(`a\n${'1\n'.repeat(600)}`), /more than 500 rows/);
});

test('policy: pure checks', () => {
  const env = { name: 'Prod', environmentId: 'e1', production: true };
  const guard = { perStep: [{ stepId: 's1', risk: { write: true } }] };
  assert.equal(policy.evaluate({ guard, environment: env, allowWrite: true, allowEnv: ['prod'] }).ok, true);
  assert.equal(policy.evaluate({ guard, environment: env, allowWrite: true, allowEnv: [] }).reasons.length, 2);
  assert.equal(policy.evaluate({ guard: { perStep: [] }, environment: { name: 'Dev', environmentId: 'd', production: false }, allowEnv: [] }).ok, true);
  assert.deepEqual(policy.parseAllowList(' a, b ,,c'), ['a', 'b', 'c']);
  assert.deepEqual(policy.parseAllowList(undefined), []);
  assert.equal(policy.isAllowListed(['E1'], env), true, 'an environment id works too');
});

test('redactor: known secrets, bearer tokens and key=value secrets are removed from text and objects', () => {
  const r = createRedactor(['my-secret-value-1234']);
  assert.doesNotMatch(r.text('x my-secret-value-1234 y'), /my-secret/);
  assert.doesNotMatch(r.text('Authorization: Bearer abcdefghijklmnop1234567890'), /abcdefghijklmnop/);
  assert.doesNotMatch(JSON.stringify(r.deep({ password: 'hunter2hunter2', nested: { note: 'my-secret-value-1234' } })), /hunter2|my-secret/);
});

test('junit escaping: markup, quotes and control characters cannot break the XML', () => {
  assert.equal(esc('<a href="x">&\u0007</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  const xml = render('junit', { command: 'run', flow: { name: 'a<b>"c"' }, environment: { name: 'e' }, iterations: [{ index: 1, status: 'failed', steps: [{ id: 's1', operationId: 'o', method: 'GET', path: '/x?a=1&b=2', outcome: 'failed', message: '</failure><x/>' }] }], summary: {} }, createRedactor([]));
  assert.doesNotMatch(xml, /<\/failure><x\/>/);
  assert.match(xml, /&amp;b=2/);
});
