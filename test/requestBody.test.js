const test = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeRequestBody,
  requestBodyContentTypes,
  validateRequestBody,
  finalizeContentType,
  serializeRequestBody,
} = require('../lib/requestBody');

test('normalizes legacy bodies and distinguishes empty raw bodies from none', async () => {
  assert.deepEqual(normalizeRequestBody('hello'), { mode: 'raw', raw: 'hello', mediaType: null });
  assert.deepEqual(normalizeRequestBody({ body: 'hello' }), { mode: 'raw', raw: 'hello', mediaType: null });

  const none = await serializeRequestBody({ mode: 'none' });
  const empty = await serializeRequestBody({ mode: 'raw', raw: '' });
  assert.equal(none.body, null);
  assert.equal(none.contentType, null);
  assert.deepEqual(empty.body, Buffer.alloc(0));
  assert.equal(empty.contentType, 'text/plain; charset=utf-8');
});

test('serializes raw UTF-8 and resolves explicit content type by header name', async () => {
  const result = await serializeRequestBody(
    { mode: 'raw', raw: '{"message":"héllo"}', mediaType: 'application/json' },
    { headers: { 'cOnTeNt-TyPe': 'Application/Problem+JSON' } },
  );
  assert.deepEqual(result.body, Buffer.from('{"message":"héllo"}'));
  assert.equal(result.contentType, 'Application/Problem+JSON');
  assert.equal(result.preview, '{"message":"héllo"}');
  assert.equal(result.metadata.size, 20);
});

test('validates media type parameters without ambiguous equals signs', () => {
  const raw = { mode: 'raw', raw: 'text' };
  assert.deepEqual(validateRequestBody({ ...raw, mediaType: 'text/plain; charset=utf-8; note=a=b' }), []);
  assert.match(validateRequestBody({ ...raw, mediaType: `text/plain; ${'a='.repeat(10000)};` })[0], /valid media type/);
  assert.match(validateRequestBody({ ...raw, mediaType: 'text/plain;=value' })[0], /valid media type/);
});

test('serializes and validates form-urlencoded fields', async () => {
  const result = await serializeRequestBody({
    mode: 'form-urlencoded',
    fields: [
      { name: 'q', value: 'hello world' },
      { key: 'tag', value: 'a&b', enabled: true },
      { name: 'ignored', value: 'no', enabled: false },
    ],
  });
  assert.equal(result.body.toString(), 'q=hello+world&tag=a%26b');
  assert.equal(result.contentType, 'application/x-www-form-urlencoded');
  assert.deepEqual(validateRequestBody({ mode: 'form-urlencoded', fields: [{ name: 'q' }] }), [
    'Each form-urlencoded field requires string name and value properties.',
  ]);
});

test('serializes GraphQL and rejects malformed variable JSON', async () => {
  const result = await serializeRequestBody({
    mode: 'graphql',
    query: 'query One($id: ID!) { item(id: $id) { id } }',
    operationName: 'One',
    variables: '{"id":"7"}',
  });
  assert.deepEqual(JSON.parse(result.body.toString()), {
    query: 'query One($id: ID!) { item(id: $id) { id } }',
    variables: { id: '7' },
    operationName: 'One',
  });
  assert.equal(result.contentType, 'application/json');
  assert.match(validateRequestBody({ mode: 'graphql', query: 'query X { x }', variables: '{bad' })[0],
    /valid JSON/);
});

test('derives and selects OpenAPI request body content types', () => {
  const operation = {
    definition: {
      operation: {
        requestBody: { content: { 'application/x-www-form-urlencoded': {}, 'application/json': {} } },
      },
    },
  };
  assert.deepEqual(requestBodyContentTypes(operation), [
    'application/x-www-form-urlencoded', 'application/json',
  ]);
  assert.equal(finalizeContentType({ mode: 'form-urlencoded', fields: [] }, { operation }),
    'application/x-www-form-urlencoded');
  assert.equal(finalizeContentType({ mode: 'raw', raw: '{}' }, {
    operation: { definition: { operation: { requestBody: { content: { 'Application/JSON': {} } } } } },
  }), 'Application/JSON');
  assert.equal(finalizeContentType({ mode: 'raw', raw: '{"ok":true}' }), 'application/json');
  assert.equal(finalizeContentType({ mode: 'raw', raw: '<item>true</item>' }), 'application/xml');
  assert.equal(finalizeContentType({ mode: 'raw', raw: 'name=Reqzen&enabled=true' }),
    'application/x-www-form-urlencoded');
});

test('constructs exact multipart bytes with an injectable boundary', async () => {
  const result = await serializeRequestBody({
    mode: 'multipart',
    fields: [
      { name: 'title', value: 'hello' },
      { name: 'upload', type: 'file', value: 'chosen-file' },
    ],
  }, {
    boundary: () => 'fixed-boundary',
    resolveFile: async (file) => {
      assert.equal(file, 'chosen-file');
      return { buffer: Buffer.from([0, 1, 255]), name: 'data.bin', size: 3, contentType: 'application/octet-stream' };
    },
  });
  const expected = Buffer.concat([
    Buffer.from('--fixed-boundary\r\nContent-Disposition: form-data; name="title"\r\n\r\nhello\r\n'),
    Buffer.from('--fixed-boundary\r\nContent-Disposition: form-data; name="upload"; filename="data.bin"\r\n'),
    Buffer.from('Content-Type: application/octet-stream\r\n\r\n'),
    Buffer.from([0, 1, 255]),
    Buffer.from('\r\n--fixed-boundary--\r\n'),
  ]);
  assert.deepEqual(result.body, expected);
  assert.equal(result.contentType, 'multipart/form-data; boundary=fixed-boundary');
  assert.deepEqual(result.metadata.files, [{ name: 'upload', fileName: 'data.bin', size: 3 }]);

  const overridden = await serializeRequestBody({
    mode: 'multipart',
    mediaType: 'multipart/form-data',
    fields: [{ name: 'title', value: 'hello' }],
  }, { headers: { 'Content-Type': 'multipart/form-data; boundary=stale' }, boundary: 'fresh-boundary' });
  assert.equal(overridden.contentType, 'multipart/form-data; boundary=fresh-boundary');

  const mixed = await serializeRequestBody({
    mode: 'multipart',
    mediaType: 'multipart/related; type=application/json; start="<root@example.test>"',
    fields: [{ name: 'part', value: 'hello' }],
  }, { boundary: 'mixed-boundary' });
  assert.equal(mixed.contentType, 'multipart/related; type=application/json; start="<root@example.test>"; boundary=mixed-boundary');
});

test('reads binary bodies through the injected resolver', async () => {
  const result = await serializeRequestBody(
    { mode: 'binary', file: 'avatar' },
    { resolveFile: async () => ({
      buffer: Buffer.from([0, 2, 4]),
      name: 'avatar.png',
      size: 3,
      contentType: 'image/png',
    }) },
  );
  assert.deepEqual(result.body, Buffer.from([0, 2, 4]));
  assert.equal(result.contentType, 'image/png');
  assert.equal(result.preview, '[binary data, 3 bytes]');
  assert.deepEqual(result.metadata.file, { name: 'avatar.png', size: 3, contentType: 'image/png' });
});

test('enforces body limits and validates mode and multipart fields', async () => {
  assert.match(validateRequestBody({ mode: 'unknown' })[0], /mode must be one of/);
  assert.match(validateRequestBody({ mode: 'multipart', fields: [{ value: 'x' }] })[0], /valid name/);
  await assert.rejects(
    serializeRequestBody({ mode: 'raw', raw: 'x'.repeat(1024 * 1024 + 1) }),
    /larger than 1 MB/,
  );
});

test('accepts renderer body shape and strips no body from transport', async () => {
  const form = await serializeRequestBody({
    mode: 'form-urlencoded',
    mediaType: 'application/x-www-form-urlencoded',
    fields: [{ key: 'name', value: 'Reqzen', enabled: true }],
  });
  assert.equal(form.body.toString(), 'name=Reqzen');
  assert.equal(form.contentType, 'application/x-www-form-urlencoded');

  const multipart = await serializeRequestBody({
    mode: 'multipart',
    mediaType: 'multipart/form-data',
    multipartFields: [
      { kind: 'text', key: 'name', value: 'Reqzen', enabled: true },
      { kind: 'file', key: 'upload', value: '', enabled: true, file: { id: 'file-1' } },
    ],
  }, {
    boundary: 'renderer-boundary',
    resolveFile: async () => ({
      buffer: Buffer.from('file bytes'), name: 'data.txt', size: 10, contentType: 'text/plain; charset=utf-8',
    }),
  });
  assert.match(multipart.contentType, /^multipart\/form-data; boundary=renderer-boundary$/);
  assert.match(multipart.body.toString('latin1'), /name="upload"; filename="data\.txt"/);

  const none = await serializeRequestBody({ mode: 'none', value: 'stale' });
  assert.equal(none.body, null);
  await assert.rejects(
    serializeRequestBody({ mode: 'none' }, {
      operation: { definition: { operation: { requestBody: { required: true, content: { 'application/json': {} } } } } },
    }),
    /requires a request body/,
  );
});
