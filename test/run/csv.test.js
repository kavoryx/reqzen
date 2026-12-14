const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRows } = require('../../lib/run/csv');

test('plain CSV with a header becomes one object per row', () => {
  const r = parseRows('orderId,note\n15,hello\n16,world\n');
  assert.equal(r.ok, true);
  assert.deepEqual(r.columns, ['orderId', 'note']);
  assert.deepEqual(r.rows, [{ orderId: '15', note: 'hello' }, { orderId: '16', note: 'world' }]);
});
test('quotes, doubled quotes, commas and line breaks inside values, CRLF and a BOM', () => {
  const r = parseRows('﻿a,b\r\n"x, y","say ""hi"""\r\n"line\nbreak",z\r\n');
  assert.equal(r.ok, true);
  assert.deepEqual(r.rows, [{ a: 'x, y', b: 'say "hi"' }, { a: 'line\nbreak', b: 'z' }]);
});
test('JSON arrays of flat objects work and missing keys become empty', () => {
  const r = parseRows('[{"id":1,"ok":true},{"id":2,"extra":{"a":1}}]');
  assert.equal(r.ok, true);
  assert.deepEqual(r.columns, ['id', 'ok', 'extra']);
  assert.deepEqual(r.rows[1], { id: '2', ok: '', extra: '{"a":1}' });
});
test('bad column names, duplicates, ragged rows, empty data and unclosed quotes are explained', () => {
  assert.match(parseRows('1bad,ok\n1,2').problems[0], /not a usable column name/);
  assert.match(parseRows('a,A\n1,2').problems.join(' '), /same name/);
  assert.match(parseRows('a,b\n1').problems[0], /Row 1 has 1 values/);
  assert.match(parseRows('a,b\n').problems.join(' '), /no rows/);
  assert.match(parseRows('a\n"open').problems[0], /not closed/);
  assert.match(parseRows('{"a":1}').problems[0], /list of objects/);
  assert.match(parseRows('[1,2]').problems[0], /list of objects/);
  assert.match(parseRows('[oops').problems[0], /not valid JSON/);
});
test('the row cap keeps the first rows and says so; the hard cap and size limits hold', () => {
  const text = `n\n${Array.from({ length: 30 }, (_v, i) => i).join('\n')}`;
  const r = parseRows(text, { limit: 10 });
  assert.equal(r.rows.length, 10);
  assert.equal(r.truncated, true);
  assert.equal(r.total, 30);
  assert.equal(parseRows(text, { limit: 999999 }).rows.length, 30);
  assert.match(parseRows('x'.repeat(5 * 1024 * 1024 + 1)).problems[0], /larger than 5 MB/);
  assert.match(parseRows(`a\n${'x'.repeat(2001)}`).problems[0], /longer than 2000/);
});
