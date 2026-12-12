const test = require('node:test');
const assert = require('node:assert/strict');

let g;
test.before(async () => { g = await import('../../lib/graphql/guards.mjs'); });

test('depth, fields and aliases of a plain query', () => {
  const m = g.measureDocument('query Q($a: Int = 1) { orders(page: $a, filter: { x: [1, 2] }) { content { id items { id name } } total } }');
  assert.deepEqual({ depth: m.depth, fields: m.fields, aliases: m.aliases, readable: m.readable }, { depth: 4, fields: 7, aliases: 0, readable: true });
});

test('aliases are counted; strings and comments are ignored', () => {
  const m = g.measureDocument('# { { {\n{ a: item(id: "{ b { c } }") { id } b: item(id: "2") { id } }');
  assert.equal(m.aliases, 2);
  assert.equal(m.depth, 2);
  assert.equal(m.fields, 4);
});

test('fragments are expanded, inline fragments add no depth, cycles are cut', () => {
  const m = g.measureDocument('query { a { ...F } } fragment F on T { b { ... on U { c { d } } } ...F }');
  assert.equal(m.depth, 4); // a(1) > b(2) > c(3) > d(4); the cycle ...F inside F is cut
});

test('directives and arguments with nested braces do not confuse the reader', () => {
  const m = g.measureDocument('query ($v: In = {a: [1, {b: 2}]}) @live { a(x: {y: {z: 1}}) @include(if: true) { b } }');
  assert.equal(m.readable, true);
  assert.equal(m.depth, 2);
  assert.equal(m.fields, 2);
});

test('an unreadable document gives no measure and no warnings', () => {
  for (const bad of ['', 'query { a ', 'query { a } }', 'nonsense', '{ a(b: ) { }']) {
    const m = g.measureDocument(bad);
    assert.equal(g.evaluateGuards(m).length, 0, bad);
  }
  assert.equal(g.measureDocument('query { a ').readable, false);
});

function deep(n) { return `{ ${'a { '.repeat(n)}id${' }'.repeat(n)} }`; }

test('default thresholds are 8 / 200 / 20 and warn only above them', () => {
  assert.deepEqual({ ...g.DEFAULT_THRESHOLDS }, { depth: 8, fields: 200, aliases: 20 });
  assert.equal(g.evaluateGuards(g.measureDocument(deep(7))).length, 0); // depth 8
  const warned = g.evaluateGuards(g.measureDocument(deep(8))); // depth 9
  assert.equal(warned.length, 1);
  assert.equal(warned[0].id, 'depth');
  assert.match(warned[0].message, /9 levels deep/);
});

test('field and alias thresholds', () => {
  const wide = `{ ${Array.from({ length: 201 }, (_v, i) => `f${i}`).join(' ')} }`;
  assert.deepEqual(g.evaluateGuards(g.measureDocument(wide)).map((w) => w.id), ['fields']);
  const aliased = `{ ${Array.from({ length: 21 }, (_v, i) => `a${i}: x`).join(' ')} }`;
  assert.deepEqual(g.evaluateGuards(g.measureDocument(aliased)).map((w) => w.id), ['aliases']);
});

test('custom thresholds apply; invalid values fall back to the defaults', () => {
  const m = g.measureDocument(deep(3));
  assert.equal(g.evaluateGuards(m, { depth: 3 }).length, 1);
  assert.equal(g.evaluateGuards(m, { depth: 4 }).length, 0);
  assert.deepEqual(g.normalizeThresholds({ depth: -1, fields: 'x', aliases: 2.5 }), { depth: 8, fields: 200, aliases: 20 });
});

test('the saved preference is sanitized to positive whole numbers', () => {
  const prefs = require('../../lib/preferences');
  assert.deepEqual(prefs.sanitize({}).graphqlGuards, { depth: 8, fields: 200, aliases: 20 });
  assert.deepEqual(prefs.sanitize({ graphqlGuards: { depth: 12, fields: 0, aliases: 'x' } }).graphqlGuards, { depth: 12, fields: 200, aliases: 20 });
  assert.deepEqual(prefs.sanitizeGraphqlGuards({ depth: 1e9, fields: 5.5, aliases: 3 }), { depth: 8, fields: 200, aliases: 3 });
});
