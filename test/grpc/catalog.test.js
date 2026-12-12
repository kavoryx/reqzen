const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSchema } = require('../../lib/grpc/proto');
const { templateFor } = require('../../lib/grpc/template');
const { describe } = require('../../lib/grpc/catalog');
const { encodeMessage } = require('../../lib/grpc/codec');

const schema = buildSchema({ 'a.proto': `syntax = "proto3"; package t;
  message Req { string id = 1; int32 n = 2; int64 big = 3; bool on = 4; bytes raw = 5; Color c = 6; repeated string tags = 7; map<string, int32> m = 8; Inner inner = 9; oneof pick { string x = 10; int32 y = 11; } float f = 12; }
  message Inner { string name = 1; Inner next = 2; } enum Color { RED = 0; GREEN = 1; }
  message Res { string ok = 1; }
  service S { rpc GetThing (Req) returns (Res); rpc ListThings (Req) returns (stream Res); rpc MakeThing (stream Req) returns (Res); rpc Talk (stream Req) returns (stream Res); }` });

test('the starting message has every field empty, leaves oneof members out, and is a valid message', () => {
  const t = templateFor(schema, 't.Req');
  assert.deepEqual(Object.keys(t), ['id', 'n', 'big', 'on', 'raw', 'c', 'tags', 'm', 'inner', 'f']);
  assert.deepEqual([t.id, t.n, t.big, t.on, t.raw, t.c, t.tags, t.m, t.f], ['', 0, '0', false, '', 'RED', [], {}, 0]);
  assert.deepEqual(t.inner.name, '');
  assert.doesNotThrow(() => encodeMessage(schema, 't.Req', t));
});

test('a message that contains itself stops after a few levels', () => {
  let node = templateFor(schema, 't.Inner'); let depth = 0;
  while (node.next && Object.keys(node.next).length) { node = node.next; depth += 1; }
  assert.ok(depth <= 4);
});

test('the catalog lists methods with their kind, the assumed class and a template', () => {
  const { services, problems } = describe(schema);
  assert.deepEqual(problems, []);
  assert.deepEqual(services.map((s) => s.name), ['t.S']);
  assert.deepEqual(services[0].methods.map((m) => [m.name, m.kind, m.callClass]), [['GetThing', 'unary', 'read'], ['ListThings', 'server-stream', 'read'], ['MakeThing', 'client-stream', 'write'], ['Talk', 'bidirectional', 'write']]);
  assert.equal(services[0].methods[0].template.id, '');
});
