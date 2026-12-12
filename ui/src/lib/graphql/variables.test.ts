import test from 'node:test';
import assert from 'node:assert/strict';
import { coerce, defaultFormValue, emptyValue, formFromVariables, initialForm, parseTypeRef, variablesFromForm, type ArgumentSpec, type ValueError } from './variables.ts';
import { testSchema as schema } from './testSchema.ts';

const args: ArgumentSpec[] = [
  { name: 'customerId', typeRef: 'String', required: false },
  { name: 'status', typeRef: 'OrderStatus', required: false },
  { name: 'page', typeRef: 'Int', required: false, default: '0' },
  { name: 'sort', typeRef: '[Sort]', required: false },
  { name: 'since', typeRef: 'DateTime!', required: true },
];

test('type references', () => {
  assert.deepEqual(parseTypeRef('[Sort!]!'), { name: 'Sort', list: true, itemNonNull: true, nonNull: true });
  assert.deepEqual(parseTypeRef('String'), { name: 'String', list: false, itemNonNull: false, nonNull: false });
  assert.deepEqual(parseTypeRef('ID!'), { name: 'ID', list: false, itemNonNull: false, nonNull: true });
});

test('schema defaults pre-fill the form; everything else is empty; input types expand', () => {
  const form = initialForm(schema, args);
  assert.equal(form.page, '0');
  assert.equal(form.customerId, '');
  assert.deepEqual(form.sort, []);
  assert.deepEqual(emptyValue(schema, 'Sort'), { field: '', direction: '' });
  assert.equal(defaultFormValue('false'), 'false');
  assert.equal(defaultFormValue('"x"'), 'x');
  assert.deepEqual(defaultFormValue('[1,2]'), ['1', '2']);
  assert.equal(defaultFormValue(null), null);
});

test('valid form -> typed variables; unset optional arguments are left out', () => {
  const form = { ...initialForm(schema, args), customerId: 'c1', status: 'OPEN', page: '2', since: '2026-01-31T10:00:00Z', sort: [{ field: 'id', direction: 'DESC' }] };
  const r = variablesFromForm(schema, args, form);
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.variables, { customerId: 'c1', status: 'OPEN', page: 2, since: '2026-01-31T10:00:00Z', sort: [{ field: 'id', direction: 'DESC' }] });
  const minimal = variablesFromForm(schema, args, { ...initialForm(schema, args), since: '2026-01-31' });
  assert.deepEqual(minimal.variables, { page: 0, since: '2026-01-31' });
});

test('validation: required, whole numbers, enums, dates, nested required fields', () => {
  const errors = (typeRef: string, value: unknown): ValueError[] => { const e: ValueError[] = []; coerce(schema, typeRef, value as never, 'x', e); return e; };
  assert.equal(variablesFromForm(schema, args, initialForm(schema, args)).errors[0].message, 'This argument is required.');
  assert.match(errors('Int', 'abc')[0].message, /whole number/);
  assert.match(errors('Int', '1.5')[0].message, /whole number/);
  assert.match(errors('Int', '99999999999')[0].message, /32 bits/);
  assert.equal(errors('Long', '99999999999').length, 0);
  assert.match(errors('Float', 'x')[0].message, /number/);
  assert.match(errors('Boolean', 'maybe')[0].message, /true or false/);
  assert.match(errors('OrderStatus', 'NOPE')[0].message, /OPEN, SHIPPED, FULFILLED/);
  assert.match(errors('DateTime', 'yesterday')[0].message, /ISO-8601/);
  assert.equal(errors('DateTime', '2026-02-30T00:00:00Z').length, 1);
  assert.equal(errors('DateTime', '2026-01-31T10:00:00Z').length, 0);
  assert.match(errors('Object', '{bad')[0].message, /valid JSON/);
  const nested = errors('Sort', { field: '', direction: 'ASC' });
  assert.deepEqual(nested.map((e) => e.path), ['x.field']);
});

test('JSON scalars accept JSON; list items skip blanks; a single string becomes a one item list', () => {
  const e: ValueError[] = [];
  assert.deepEqual(coerce(schema, 'Object', '{"a":[1,2]}', 'x', e), { a: [1, 2] });
  assert.deepEqual(coerce(schema, '[Int]', ['1', '', '3'], 'x', e), [1, 3]);
  assert.deepEqual(coerce(schema, '[String]', 'solo', 'x', e), ['solo']);
  assert.equal(coerce(schema, '[String]', [], 'x', e), undefined);
  assert.deepEqual(e, []);
});

test('round trip: form -> variables -> form -> variables is stable', () => {
  const form = { ...initialForm(schema, args), customerId: 'c1', page: '3', since: '2026-01-31', sort: [{ field: 'id', direction: 'ASC' }] };
  const first = variablesFromForm(schema, args, form);
  const back = formFromVariables(schema, args, first.variables);
  assert.deepEqual(back.unknown, []);
  assert.deepEqual(variablesFromForm(schema, args, back.form).variables, first.variables);
  assert.deepEqual(formFromVariables(schema, args, { ...first.variables, extra: 1 }).unknown, ['extra']);
});

test('no schema: scalars still work and nothing throws', () => {
  const e: ValueError[] = [];
  assert.equal(coerce(null, 'Int', '5', 'x', e), 5);
  assert.deepEqual(emptyValue(null, 'Sort'), '');
  assert.doesNotThrow(() => variablesFromForm(null, args, {}));
});
