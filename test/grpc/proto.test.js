const test = require('node:test');
const assert = require('node:assert/strict');
const { parseFile, buildSchema, ProtoError } = require('../../lib/grpc/proto');

const SHOP = `
syntax = "proto3";
package demo.v1;
import "google/protobuf/timestamp.proto";
option java_package = "x.y";   // skipped
/* a block
   comment */
message Item {
  string id = 1;
  int64 count = 2 [deprecated = true];
  repeated string tags = 3;
  map<string, Item> kids = 4;
  Kind kind = 5;
  google.protobuf.Timestamp at = 6;
  oneof pick { string a = 7; int32 b = 8; }
  optional bool flag = 10;
  reserved 20 to 30;
  message Inner { bool ok = 1; }
  enum Kind { KIND_UNSET = 0; BIG = 1; option allow_alias = true; }
  Inner inner = 9;
}
message GetRequest { string id = 1; }
service Shop {
  option deprecated = false;
  rpc Get (GetRequest) returns (Item);
  rpc List (GetRequest) returns (stream Item);
  rpc Put (stream Item) returns (Item) { option deprecated = true; }
  rpc Chat (stream Item) returns (stream Item);
}`;

test('messages, nested types, enums, maps, oneofs and services are read and every type name is resolved', () => {
  const schema = buildSchema({ 'shop.proto': SHOP });
  assert.deepEqual(schema.problems, []);
  assert.deepEqual(Object.keys(schema.messages).sort(), ['demo.v1.GetRequest', 'demo.v1.Item', 'demo.v1.Item.Inner', 'google.protobuf.Timestamp']);
  assert.deepEqual(schema.enums['demo.v1.Item.Kind'].values, { KIND_UNSET: 0, BIG: 1 });
  const fields = Object.fromEntries(schema.messages['demo.v1.Item'].fields.map((f) => [f.name, f]));
  assert.equal(fields.kind.type, 'demo.v1.Item.Kind'); assert.equal(fields.kind.kind, 'enum');
  assert.equal(fields.inner.type, 'demo.v1.Item.Inner'); assert.equal(fields.inner.kind, 'message');
  assert.equal(fields.at.type, 'google.protobuf.Timestamp');
  assert.deepEqual(fields.kids.map, { key: 'string', value: 'demo.v1.Item' }); assert.equal(fields.kids.kind, 'map');
  assert.equal(fields.tags.repeated, true);
  assert.equal(fields.a.oneof, 'pick'); assert.equal(fields.b.oneof, 'pick');
  assert.equal(fields.flag.label, 'optional');
  const methods = Object.fromEntries(schema.services['demo.v1.Shop'].methods.map((m) => [m.name, [m.input, m.output, m.clientStreaming, m.serverStreaming]]));
  assert.deepEqual(methods.Get, ['demo.v1.GetRequest', 'demo.v1.Item', false, false]);
  assert.deepEqual(methods.List, ['demo.v1.GetRequest', 'demo.v1.Item', false, true]);
  assert.deepEqual(methods.Put, ['demo.v1.Item', 'demo.v1.Item', true, false]);
  assert.deepEqual(methods.Chat, ['demo.v1.Item', 'demo.v1.Item', true, true]);
});

test('imports come from the supplied files, and a missing import or undefined type is reported, not thrown', () => {
  const schema = buildSchema({
    'main.proto': 'syntax = "proto3"; package a; import "common.proto"; message M { common.C c = 1; Missing m = 2; }',
    'common.proto': 'syntax = "proto3"; package common; message C { string x = 1; }',
  }, { entries: ['main.proto'] });
  assert.equal(schema.messages['a.M'].fields[0].type, 'common.C');
  assert.deepEqual(schema.problems, ['a.M.m: the type Missing is not defined.']);
  const absent = buildSchema({ 'main.proto': 'syntax = "proto3"; import "nowhere.proto"; message M {}' });
  assert.deepEqual(absent.problems, ['The imported file nowhere.proto was not provided.']);
});

test('a name is looked up from the inside out, and a leading dot starts at the top', () => {
  const schema = buildSchema({ 'a.proto': 'syntax = "proto3"; package p; message Outer { message T { int32 v = 1; } T t = 1; .p.Other o = 2; } message Other { string s = 1; } message T { bool top = 1; }' });
  assert.deepEqual(schema.problems, []);
  const fields = schema.messages['p.Outer'].fields;
  assert.equal(fields[0].type, 'p.Outer.T');
  assert.equal(fields[1].type, 'p.Other');
});

test('syntax errors name the file and the line', () => {
  assert.throws(() => parseFile('syntax = "proto3";\nmessage M {\n  string = 1;\n}', 'bad.proto'), (e) => e instanceof ProtoError && /bad\.proto:3/.test(e.message));
  assert.throws(() => parseFile('message M { int32 a = 1', 'x.proto'), /ends too early|Expected/);
  assert.throws(() => parseFile('syntax = "proto9";', 'x.proto'), /Unknown syntax/);
  assert.throws(() => parseFile('message M { /* never closed', 'x.proto'), /never closed/);
  assert.throws(() => parseFile('message M { group G = 1 { } }', 'x.proto'), /Groups are not supported/);
  const schema = buildSchema({ 'bad.proto': 'message M { int32 = 1; }' });
  assert.match(schema.problems[0], /bad\.proto:1/);
});

test('proto2 files and the well-known types work without being supplied', () => {
  const schema = buildSchema({ 'a.proto': 'syntax = "proto2"; import "google/protobuf/duration.proto"; import "google/protobuf/wrappers.proto"; message M { required string a = 1; optional google.protobuf.Duration d = 2; optional google.protobuf.StringValue s = 3; repeated int32 p = 4 [packed = true]; }' });
  assert.deepEqual(schema.problems, []);
  assert.equal(schema.messages['a'] === undefined, true);
  assert.equal(schema.messages.M.fields[3].packed, true);
  assert.equal(schema.messages.M.syntax, 'proto2');
});
