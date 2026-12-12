const test = require('node:test');
const assert = require('node:assert/strict');
const { checkRegex } = require('../lib/safeRegex');
const scanRules = require('../lib/scanRules');

const rejected = ['(a+)+$', '(a*)*b', '(.*a){20}', '(a|a)*', '(a|ab)+c', '([a-z]+)*x', '(\\w+\\s?)*$', '(a)\\1', '(?<n>a)\\k<n>', 'x'.repeat(201), '(', '[', '(a+){2,}'];
const accepted = ['^foo$', '\\.java$', '(?:^|/)(v\\d+(?:\\.\\d+)?)(?=/|$)', '(?:^|/)(src/test|test|tests|__tests__)/', 'Test\\.java$', '(?:^|/)(?:test_[^/]*|[^/]*_test)\\.py$', '\\.(?:test|spec)\\.[cm]?[jt]sx?$', '(foo|bar)+', '[a-z]+\\d{1,3}', ''];

for (const source of rejected) test(`rejects ${JSON.stringify(source.slice(0, 30))}`, () => assert.equal(checkRegex(source).ok, false));
for (const source of accepted) test(`accepts ${JSON.stringify(source)}`, () => assert.equal(checkRegex(source).ok, true, JSON.stringify(checkRegex(source))));

test('no built-in rule set is rejected for its regular expressions', () => {
  for (const [key, preset] of Object.entries(scanRules.PRESETS)) assert.deepEqual(scanRules.validate(preset).problems.filter((p) => /pattern|expression/i.test(p)), [], key);
});

test('scanRules.validate rejects an evil pattern in each regex field', () => {
  const base = { ...scanRules.SPRING };
  for (const field of ['skipFilePattern', 'skipPathPattern', 'versionPattern']) {
    const result = scanRules.validate({ ...base, [field]: '(a+)+$' });
    assert.ok(result.problems.length > 0, field);
  }
});

test('the probe stops a slow pattern quickly', () => {
  const t = Date.now();
  checkRegex('(x+x+)+y');
  assert.ok(Date.now() - t < 1000);
});

test('a pattern that passed is remembered, a refused one is checked again every time (a busy computer must not turn a good pattern bad)', () => {
  const { checkRegex } = require('../lib/safeRegex');
  for (let i = 0; i < 3; i += 1) {
    assert.deepEqual(checkRegex('^[a-z]+$'), { ok: true, reason: '' });
    assert.equal(checkRegex('(a+)+$').ok, false);
    assert.equal(checkRegex('(a|a)*b').ok, false);
    assert.equal(checkRegex('[').ok, false);
  }
  assert.equal(checkRegex('abc', 'i').ok, true, 'the same text with other flags is its own entry');
  assert.equal(checkRegex('a'.repeat(300)).ok, false, 'the length limit is checked before anything is remembered');
});
