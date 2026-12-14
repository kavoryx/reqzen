const test = require('node:test');
const assert = require('node:assert/strict');
const { start, reflectionService } = require('../fixtures/servers/grpc');
const { buildSchema } = require('../../lib/grpc/proto');
const { encodeFileDescriptor, schemaFromDescriptors, decodeFileDescriptor } = require('../../lib/grpc/descriptors');
const { discover } = require('../../lib/grpc/reflection');
const fs = require('node:fs');
const path = require('node:path');

const SHOP = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'grpc', 'shop.proto'), 'utf8');
const shape = (schema) => JSON.stringify({
  m: Object.fromEntries(Object.entries(schema.messages).map(([k, v]) => [k, v.fields.map((f) => [f.name, f.number, f.type, f.kind, f.repeated, f.oneof, f.map && `${f.map.key}>${f.map.value}`, f.label])])),
  e: Object.fromEntries(Object.entries(schema.enums).map(([k, v]) => [k, v.values])),
  s: Object.fromEntries(Object.entries(schema.services).map(([k, v]) => [k, v.methods.map((m) => [m.name, m.input, m.output, m.clientStreaming, m.serverStreaming])])),
});

test('a schema written as descriptors and read back is the same schema, including maps, oneofs, optional fields and nested types', () => {
  const text = `${SHOP}\nmessage Extra { map<string,int32> m = 1; oneof o { string a = 2; int32 b = 3; } optional bool flag = 4; Inner inner = 5; message Inner { Kind k = 1; } enum Kind { K0 = 0; K1 = 1; } repeated Kind ks = 6; map<int32, Inner> byId = 7; }`;
  const original = buildSchema({ 'shop.proto': text });
  const back = schemaFromDescriptors([decodeFileDescriptor(encodeFileDescriptor(original, 'shop.proto'))]);
  assert.deepEqual(back.problems, []);
  assert.equal(shape(back), shape(original));
});

test('reflection lists the services and describes them, so a call can be made without a .proto file', async () => {
  const fixture = await start({ reflection: reflectionService({ schema: buildSchema({ 'shop.proto': SHOP }) }) });
  try {
    const found = await discover({ url: fixture.url });
    assert.deepEqual(found.services, ['demo.v1.Shop']);
    assert.equal(found.version, 'grpc.reflection.v1');
    assert.equal(shape(found.schema), shape(buildSchema({ 'shop.proto': SHOP })));
    const reflected = fixture.requests.filter((r) => /ServerReflection/.test(r.path));
    assert.equal(reflected.length, 1);
    assert.match(reflected[0].path, /grpc\.reflection\.v1\.ServerReflection\/ServerReflectionInfo/);
  } finally { await fixture.close(); }
});

test('a server that only knows the older reflection name is asked again with it', async () => {
  const fixture = await start({ reflection: reflectionService({ schema: buildSchema({ 'shop.proto': SHOP }), versions: ['v1alpha'] }) });
  try {
    const found = await discover({ url: fixture.url });
    assert.equal(found.version, 'grpc.reflection.v1alpha');
    assert.deepEqual(found.services, ['demo.v1.Shop']);
  } finally { await fixture.close(); }
});

test('a server without reflection gets a plain explanation', async () => {
  const fixture = await start();
  try {
    await assert.rejects(discover({ url: fixture.url }), /does not offer gRPC reflection\. Load the \.proto files instead/);
  } finally { await fixture.close(); }
});

test('reflection obeys the destination rule', async () => {
  const fixture = await start({ reflection: reflectionService({ schema: buildSchema({ 'shop.proto': SHOP }) }) });
  try {
    await assert.rejects(discover({ url: fixture.url, policy: { origin: 'http://127.0.0.1:9', allowPrivate: true } }), /no longer matches the selected environment/);
  } finally { await fixture.close(); }
});
