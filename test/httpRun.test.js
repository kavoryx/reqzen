const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { send, requestHeaders } = require('../lib/httpRun');
const { serializeRequestBody } = require('../lib/requestBody');

test('adds bearer auth only when access-token auth is selected', () => {
  assert.deepEqual(requestHeaders({ Accept: 'application/json' }, 'secret', false), {
    Accept: 'application/json',
    Authorization: 'Bearer secret',
  });
  assert.deepEqual(requestHeaders({ Accept: 'application/json' }, '', true), {
    Accept: 'application/json',
  });
  assert.deepEqual(requestHeaders({ Authorization: 'Basic abc' }, 'ignored', true), {
    Authorization: 'Basic abc',
  });
});

test('sends HTTP requests to local development servers', async (t) => {
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/plain' });
    res.end('local response');
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const address = server.address();
  const response = await send({
    method: 'GET',
    url: `http://127.0.0.1:${address.port}/health`,
    headers: {},
    body: null,
  });
  assert.equal(response.status, 200);
  assert.equal(response.body, 'local response');
});

test('explains when an HTTPS address points to a plain HTTP server', async (t) => {
  const server = http.createServer((_req, res) => res.end('plain HTTP'));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const address = server.address();
  await assert.rejects(
    send({
      method: 'GET',
      url: `https://127.0.0.1:${address.port}/health`,
      headers: {},
      body: null,
    }),
    /change the environment address from https:\/\/ to http:\/\//,
  );
});

test('sends the finalized request body and media type for write methods', async (t) => {
  const received = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      received.push({
        method: req.method,
        contentType: req.headers['content-type'],
        body: Buffer.concat(chunks).toString(),
      });
      res.end('ok');
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const address = server.address();
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const serialized = await serializeRequestBody({ mode: 'raw', value: '{"enabled":true}', mediaType: 'application/json' });
    await send({
      method,
      url: `http://127.0.0.1:${address.port}/items`,
      headers: { 'Content-Type': serialized.contentType },
      body: serialized.body,
    });
  }
  assert.deepEqual(received, ['POST', 'PUT', 'PATCH', 'DELETE'].map((method) => ({
    method,
    contentType: 'application/json',
    body: '{"enabled":true}',
  })));
});

test('refuses unsupported request protocols in the transport', async () => {
  await assert.rejects(
    send({ method: 'GET', url: 'ftp://localhost/resource', headers: {}, body: null }),
    /Only http and https requests can be sent/,
  );
});

test('pins an exact approved origin and blocks link-local destinations before connecting', async (t) => {
  const server = http.createServer((_req, res) => res.end('ok'));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  await assert.doesNotReject(send({
    method: 'GET', url: `http://127.0.0.1:${port}/`, headers: {}, body: null,
    policy: { origin: `http://127.0.0.1:${port}`, allowPrivate: true },
  }));
  await assert.rejects(send({
    method: 'GET', url: `http://127.0.0.1:${port}/`, headers: {}, body: null,
    policy: { origin: `http://localhost:${port}`, allowPrivate: true },
  }), /no longer matches/);
  await assert.rejects(send({
    method: 'GET', url: 'http://169.254.169.254/latest/meta-data', headers: {}, body: null,
    policy: { origin: 'http://169.254.169.254', allowPrivate: true },
  }), /blocked link-local/);
});

test('supports the HTTP client all-address lookup mode when pinning a resolved origin', async (t) => {
  const server = http.createServer((_req, res) => res.end('resolved response'));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '::', resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const port = server.address().port;
  const response = await send({
    method: 'GET', url: `http://localhost:${port}/`, headers: {},
    body: null, policy: { origin: `http://localhost:${port}`, allowPrivate: true },
  });
  assert.equal(response.status, 200);
  assert.equal(response.body, 'resolved response');
});
