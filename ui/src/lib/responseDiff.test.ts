import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_DIFF_LINES, diffBodies, diffHeaders } from './responseDiff.ts';

test('equal bodies are the same, whatever the spacing', () => {
  assert.equal(diffBodies('{"a":1}', '{"a":1}').mode, 'same');
  assert.equal(diffBodies('{"a":1}', '{ "a": 1 }').mode, 'same');
  assert.equal(diffBodies(null, '').mode, 'same');
});

test('JSON bodies are compared by path: added, removed and changed values', () => {
  const r = diffBodies('{"id":1,"name":"a","tags":["x","y"],"gone":true}', '{"id":1,"name":"b","tags":["x"],"new":{"k":2}}');
  assert.equal(r.mode, 'json');
  const by = Object.fromEntries(r.lines.map((l) => [l.path, l]));
  assert.deepEqual([by.name.kind, by.name.before, by.name.after], ['changed', '"a"', '"b"']);
  assert.equal(by['tags[1]'].kind, 'removed');
  assert.equal(by.gone.kind, 'removed');
  assert.equal(by['new.k'].kind, 'added');
  assert.ok(!by.id);
});

test('other bodies are compared line by line', () => {
  const r = diffBodies('one\ntwo\nthree', 'one\n2\nthree\nfour');
  assert.equal(r.mode, 'text');
  assert.deepEqual(r.lines.map((l) => [l.kind, l.path]), [['removed', 'line 2'], ['added', 'line 2'], ['added', 'line 4']]);
});

test('a JSON body against plain text falls back to text, and big diffs are capped', () => {
  assert.equal(diffBodies('{"a":1}', 'oops').mode, 'text');
  const many = (n: number) => JSON.stringify(Object.fromEntries(Array.from({ length: n }, (_, i) => [`k${i}`, i])));
  const r = diffBodies(many(MAX_DIFF_LINES + 50), '{}');
  assert.equal(r.lines.length, MAX_DIFF_LINES);
  assert.equal(r.truncated, true);
});

test('headers compare by name ignoring case', () => {
  const lines = diffHeaders({ 'Content-Type': 'a', 'X-Old': '1' }, { 'content-type': 'b', 'x-new': '2' });
  assert.deepEqual(lines.map((l) => [l.kind, l.path]), [['changed', 'content-type'], ['removed', 'x-old'], ['added', 'x-new']]);
});
