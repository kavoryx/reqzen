const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSchema } = require('../../lib/grpc/proto');
const { encodeMessage, decodeMessage, CodecError } = require('../../lib/grpc/codec');

const schema = buildSchema({ 'a.proto': `syntax = "proto3"; package t;
  message Test1 { int32 a = 1; } message Test2 { string b = 2; } message Test3 { Test1 c = 3; } message Test4 { string d = 4; repeated int32 e = 6; }
  message All { int32 i32 = 1; sint32 s32 = 2; int64 i64 = 3; uint64 u64 = 4; sint64 s64 = 5; fixed32 f32 = 6; sfixed64 sf64 = 7; bool b = 8; float fl = 9; double db = 10;
    string s = 11; bytes by = 12; Color color = 13; repeated string names = 14; map<string, int32> counts = 15; map<int32, Test1> byId = 16; optional int32 maybe = 17; oneof o { string x = 18; int32 y = 19; } }
  enum Color { RED = 0; GREEN = 1; }` });
const roundTrip = (type, json) => decodeMessage(schema, type, encodeMessage(schema, type, json));
const hex = (type, json) => encodeMessage(schema, type, json).toString('hex');

test('the examples from the protobuf encoding guide encode to the documented bytes', () => {
  assert.equal(hex('t.Test1', { a: 150 }), '089601');
  assert.equal(hex('t.Test2', { b: 'testing' }), '120774657374696e67');
  assert.equal(hex('t.Test3', { c: { a: 150 } }), '1a03089601');
  assert.equal(hex('t.Test4', { d: 'x', e: [3, 270, 86942] }), '220178' + '3206038e029ea705');
  assert.deepEqual(decodeMessage(schema, 't.Test1', Buffer.from('089601', 'hex')), { a: 150 });
});

test('every scalar type survives a round trip, including negatives and 64-bit values as strings', () => {
  const json = {
    i32: -2147483648, s32: -3, i64: '-9223372036854775808', u64: '18446744073709551615', s64: '-9007199254740993', f32: 4294967295, sf64: '-5',
    b: true, fl: 1.5, db: -0.000123, s: 'héllo ✓', by: 'AQID', color: 'GREEN', names: ['a', '', 'c'], counts: { x: 1, y: -2 }, byId: { 7: { a: 9 } }, maybe: 0, x: 'one',
  };
  assert.deepEqual(roundTrip('t.All', json), json);
});

test('proto3 leaves out default values on the wire, but an optional or oneof field keeps a zero', () => {
  assert.equal(hex('t.All', { i32: 0, s: '', b: false, color: 'RED' }), '');
  assert.equal(hex('t.All', { maybe: 0 }), '8801' + '00');
  assert.equal(hex('t.All', { y: 0 }), '9801' + '00');
});

test('either spelling of a field name is accepted, and output uses lowerCamelCase', () => {
  const schema2 = buildSchema({ 'a.proto': 'syntax = "proto3"; message M { string first_name = 1; }' });
  assert.equal(encodeMessage(schema2, 'M', { firstName: 'a' }).toString('hex'), encodeMessage(schema2, 'M', { first_name: 'a' }).toString('hex'));
  assert.deepEqual(decodeMessage(schema2, 'M', encodeMessage(schema2, 'M', { first_name: 'a' })), { firstName: 'a' });
});

test('values that do not fit or do not match are refused with the path to them', () => {
  const bad = (json, pattern) => assert.throws(() => encodeMessage(schema, 't.All', json), (e) => e instanceof CodecError && pattern.test(e.message));
  bad({ i32: 2147483648 }, /i32: 2147483648 does not fit in int32/);
  bad({ i32: 1.5 }, /i32: Expected a whole number/);
  bad({ u64: '-1' }, /u64: -1 does not fit in uint64/);
  bad({ s: 5 }, /s: Expected text/);
  bad({ b: 'yes' }, /b: Expected true or false/);
  bad({ by: '***' }, /by: Expected base64 text/);
  bad({ color: 'BLUE' }, /color: Expected one of RED, GREEN/);
  bad({ names: 'a' }, /names: Expected a list/);
  bad({ names: ['a', 2] }, /names\[1\]: Expected text/);
  bad({ counts: { a: 'x' } }, /counts\.a: Expected a whole number/);
  bad({ nope: 1 }, /nope: t\.All has no field called nope/);
  assert.throws(() => encodeMessage(schema, 't.All', [1]), /Expected an object/);
});

test('truncated or odd input is explained, unknown fields are kept, and nesting is limited', () => {
  assert.throws(() => decodeMessage(schema, 't.Test2', Buffer.from('120774', 'hex')), /cut short/);
  assert.throws(() => decodeMessage(schema, 't.Test1', Buffer.from('08ffffffffffffffffffff', 'hex')), /too long/);
  const unknown = decodeMessage(schema, 't.Test1', Buffer.from('08960178' + '05', 'hex'));
  assert.equal(unknown.a, 150);
  assert.deepEqual(unknown._unknown, [{ number: 15, wire: 'varint', value: '5' }]);
  const deep = buildSchema({ 'a.proto': 'syntax = "proto3"; message N { N next = 1; }' });
  let json = {}; for (let i = 0; i < 80; i += 1) json = { next: json };
  assert.throws(() => encodeMessage(deep, 'N', json), /nested too deeply/);
});

test('special float values travel as strings and unpacked repeated numbers are read too', () => {
  const out = roundTrip('t.All', { fl: 'NaN', db: 'Infinity' });
  assert.deepEqual(out, { fl: 'NaN', db: 'Infinity' });
  assert.deepEqual(decodeMessage(schema, 't.Test4', Buffer.from('3003' + '308e02', 'hex')), { e: [3, 270] });
  const proto2 = buildSchema({ 'a.proto': 'syntax = "proto2"; message P { repeated int32 e = 1; repeated int32 q = 2 [packed = true]; }' });
  assert.equal(encodeMessage(proto2, 'P', { e: [1, 2] }).toString('hex'), '08010802');
  assert.equal(encodeMessage(proto2, 'P', { q: [1, 2] }).toString('hex'), '1202' + '0102');
});
