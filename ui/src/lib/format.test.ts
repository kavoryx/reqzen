import test from 'node:test';
import assert from 'node:assert/strict';
import { shellQuote, jsonProperties, setJsonProperty } from './format.ts';
// prettyXml and xmlProperties need a browser DOM (DOMParser); they are covered by the end-to-end tests.

test('shellQuote wraps in single quotes and escapes embedded quotes', () => {
  assert.equal(shellQuote('abc'), "'abc'");
  assert.equal(shellQuote("it's"), "'it'\\''s'");
  assert.equal(shellQuote(''), "''");
});

test('jsonProperties lists leaf paths in order and reports limits', () => {
  const r = jsonProperties({ a: 1, b: { c: 'x', d: [true, null] } });
  assert.deepEqual(r.items.map((i) => i.path), ['a', 'b.c', 'b.d.0', 'b.d.1']);
  assert.equal(r.limited, false);
  assert.deepEqual(jsonProperties('plain').items, []);
  const big = Object.fromEntries(Array.from({ length: 800 }, (_, i) => [`k${i}`, i]));
  const limited = jsonProperties(big);
  assert.equal(limited.items.length, 500);
  assert.equal(limited.limited, true);
});

test('setJsonProperty sets nested values and refuses unsafe or invalid paths', () => {
  assert.equal(setJsonProperty('{"a":{"b":1}}', 'a.b', 2), JSON.stringify({ a: { b: 2 } }, null, 2));
  assert.equal(JSON.parse(setJsonProperty('{}', 'x.y', 'v') as string).x.y, 'v');
  assert.equal(JSON.parse(setJsonProperty('{"l":[1,2]}', 'l.1', 9) as string).l[1], 9);
  assert.equal(setJsonProperty('{"l":[1]}', 'l.5', 9), null);
  assert.equal(setJsonProperty('{}', '__proto__.x', 1), null);
  assert.equal(setJsonProperty('{}', 'constructor.prototype.x', 1), null);
  assert.equal(setJsonProperty('not json', 'a', 1), null);
  assert.equal(setJsonProperty('{}', '', 1), null);
  assert.equal(({} as Record<string, unknown>).x, undefined);
});
