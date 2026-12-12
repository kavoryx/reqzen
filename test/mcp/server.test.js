'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { PassThrough } = require('node:stream');
const { setup } = require('./helpers');
const { startLoopback, bridgeStdio } = require('../../lib/mcp/server');

const rpc = (id, method, params) => ({ jsonrpc: '2.0', id, method, params });
const post = (url, body, headers = {}, raw) => new Promise((resolve, reject) => {
  const data = raw !== undefined ? raw : JSON.stringify(body);
  const req = http.request(url, { method: 'POST', agent: false, headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data), ...headers } }, (res) => {
    const chunks = []; res.on('data', (c) => chunks.push(c));
    res.on('end', () => { const text = Buffer.concat(chunks).toString('utf8'); resolve({ status: res.statusCode, body: text ? JSON.parse(text) : null }); });
  });
  req.on('error', reject); req.end(data);
});
const text = (reply) => JSON.parse(reply.result.content[0].text);

test('the protocol: initialize, tools/list and tools/call answer; notifications get no reply; unknown methods are refused', async () => {
  const s = setup();
  try {
    const x = s.open({});
    const init = await s.server.handle(rpc(1, 'initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 't', version: '1' } }), x.secret);
    assert.equal(init.result.serverInfo.name, 'reqzen');
    assert.ok(init.result.capabilities.tools);
    assert.equal(await s.server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }, x.secret), null);
    const list = await s.server.handle(rpc(2, 'tools/list'), x.secret);
    assert.deepEqual(list.result.tools.map((t) => t.name), ['search_catalog', 'describe_operation', 'plan_request', 'invoke', 'list_environments', 'check_action']);
    assert.ok(list.result.tools.every((t) => t.inputSchema && t.description));
    const found = await s.server.handle(rpc(3, 'tools/call', { name: 'search_catalog', arguments: { query: 'orders' } }), x.secret);
    assert.equal(found.result.isError, false);
    assert.ok(text(found).results.length > 0);
    const bad = await s.server.handle(rpc(4, 'resources/read', { uri: 'file:///etc/passwd' }), x.secret);
    assert.equal(bad.error.code, -32601);
    assert.equal((await s.server.handle({ jsonrpc: '1.0', id: 5, method: 'ping' }, x.secret)).error.code, -32600);
    assert.equal((await s.server.handle([rpc(6, 'ping')], x.secret)).error.code, -32600);
    assert.equal((await s.server.handle(rpc(7, 'tools/call', {}), x.secret)).error.code, -32602);
    const refused = await s.server.handle(rpc(8, 'tools/call', { name: 'invoke', arguments: { operationId: 'x', environmentId: 'env-dev' } }), x.secret);
    assert.equal(refused.result.isError, true);
  } finally { s.done(); }
});

test('loopback HTTP: a valid secret works; no secret, a wrong secret, a browser, another host header and a bad path are refused', async () => {
  const s = setup();
  const listener = await startLoopback({ server: s.server });
  try {
    const x = s.open({});
    const good = await post(listener.url, rpc(1, 'tools/list'), { authorization: `Bearer ${x.secret}` });
    assert.equal(good.status, 200);
    assert.equal(good.body.result.tools.length, 6);
    assert.equal((await post(listener.url, rpc(1, 'tools/list'))).status, 401);
    assert.equal((await post(listener.url, rpc(1, 'tools/list'), { authorization: `Bearer ${'z'.repeat(43)}` })).body.error.code, -32001);
    assert.equal((await post(listener.url, rpc(1, 'tools/list'), { authorization: `Bearer ${x.secret}`, origin: 'https://evil.example' })).status, 403);
    assert.equal((await post(listener.url, rpc(1, 'tools/list'), { authorization: `Bearer ${x.secret}`, host: 'evil.example' })).status, 403);
    assert.equal((await post(listener.url.replace('/mcp', '/other'), rpc(1, 'tools/list'), { authorization: `Bearer ${x.secret}` })).status, 404);
    assert.equal((await post(listener.url, null, { authorization: `Bearer ${x.secret}` }, '{not json')).status, 400);
    const big = await post(listener.url, null, { authorization: `Bearer ${x.secret}` }, JSON.stringify({ pad: 'x'.repeat(300 * 1024) })).catch(() => ({ status: 413 }));
    assert.equal(big.status, 413);
    const note = await post(listener.url, { jsonrpc: '2.0', method: 'notifications/initialized' }, { authorization: `Bearer ${x.secret}` });
    assert.equal(note.status, 202);
  } finally { await listener.close(); s.done(); }
});

test('the listener binds to the loopback address only', async () => {
  const s = setup();
  const listener = await startLoopback({ server: s.server });
  try { assert.match(listener.url, /^http:\/\/127\.0\.0\.1:\d+\/mcp$/); } finally { await listener.close(); s.done(); }
});

test('the stdio bridge forwards one message per line in order, and survives garbage and a dead app', async () => {
  const input = new PassThrough(); const output = new PassThrough();
  const seen = [];
  const bridge = bridgeStdio({ input, output, post: async (m) => { seen.push(m.method); if (m.method === 'boom') throw new Error('down'); return m.id === undefined ? null : { jsonrpc: '2.0', id: m.id, result: {} }; } });
  const lines = [];
  output.on('data', (d) => lines.push(...String(d).trim().split('\n')));
  input.write(`${JSON.stringify(rpc(1, 'ping'))}\n{broken\n${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n${JSON.stringify(rpc(2, 'boom'))}\n`);
  input.end();
  await bridge.done();
  assert.deepEqual(seen, ['ping', 'notifications/initialized', 'boom']);
  const parsed = lines.map((l) => JSON.parse(l));
  assert.equal(parsed[0].id, 1);
  assert.equal(parsed[1].error.code, -32700);
  assert.equal(parsed[2].error.code, -32000);
});

test('runBridge: forwards stdio messages to the running app over loopback, and refuses a non-loopback address or a missing secret', async () => {
  const { runBridge } = require('../../lib/mcp/bridgeMain');
  const s = setup();
  const listener = await startLoopback({ server: s.server });
  try {
    const x = s.open({});
    const stdin = new PassThrough(); const stdout = new PassThrough(); const stderr = new PassThrough();
    const lines = []; stdout.on('data', (d) => lines.push(...String(d).trim().split('\n')));
    const done = runBridge({ env: { REQZEN_MCP_URL: listener.url, REQZEN_MCP_SECRET: x.secret }, stdin, stdout, stderr });
    stdin.write(`${JSON.stringify(rpc(1, 'tools/list'))}\n`);
    stdin.end();
    assert.equal(await done, 0);
    assert.equal(JSON.parse(lines[0]).result.tools.length, 6);
    for (const env of [{ REQZEN_MCP_URL: 'http://example.com/mcp', REQZEN_MCP_SECRET: x.secret }, { REQZEN_MCP_URL: listener.url }, {}]) {
      assert.equal(await runBridge({ env, stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() }), 2);
    }
  } finally { await listener.close(); s.done(); }
});
