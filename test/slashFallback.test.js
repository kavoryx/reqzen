const test = require('node:test');
const assert = require('node:assert/strict');
const { alternateUrl, withSlashFallback, forget } = require('../lib/slashFallback');
const runCore = require('../lib/runCore');

// A fake server: `serves` lists the exact paths that answer 200; every other path answers 404 (or `other`).
function fakeSend(serves, { other = 404, log = [] } = {}) {
  const sendTo = async (url) => {
    log.push(url);
    const parsed = new URL(url);
    return { status: serves.includes(parsed.pathname) ? 200 : other, headers: {}, body: '{}' };
  };
  return { sendTo, log };
}

test.beforeEach(() => forget());

test('the other form adds or removes one trailing slash and keeps the query', () => {
  assert.equal(alternateUrl('https://h.example.com/graphql'), 'https://h.example.com/graphql/');
  assert.equal(alternateUrl('https://h.example.com/graphql/'), 'https://h.example.com/graphql');
  assert.equal(alternateUrl('https://h.example.com/api/graphql?x=1&y=a%20b'), 'https://h.example.com/api/graphql/?x=1&y=a%20b');
  assert.equal(alternateUrl('http://127.0.0.1:8080/graphql//'), 'http://127.0.0.1:8080/graphql');
});

test('there is no other form for a bare host, a non-http address or text that is not an address', () => {
  assert.equal(alternateUrl('https://h.example.com'), null);
  assert.equal(alternateUrl('https://h.example.com/'), null);
  assert.equal(alternateUrl('ws://h.example.com/graphql'), null);
  assert.equal(alternateUrl('not a url'), null);
});

test('a first answer that is not 404 is returned as is, with one request and no note', async () => {
  for (const status of [200, 401, 500]) {
    const log = [];
    const response = await withSlashFallback('https://h.example.com/graphql', async (url) => { log.push(url); return { status, headers: {}, body: 'x' }; });
    assert.equal(response.status, status);
    assert.equal(response.warnings, undefined);
    assert.equal(response.resolvedUrl, undefined);
    assert.deepEqual(log, ['https://h.example.com/graphql']);
  }
});

test('404 without the slash is retried once with it, and the answer carries a note', async () => {
  const { sendTo, log } = fakeSend(['/graphql/']);
  const response = await withSlashFallback('https://h.example.com/graphql', sendTo);
  assert.equal(response.status, 200);
  assert.equal(response.resolvedUrl, 'https://h.example.com/graphql/');
  assert.match(response.warnings[0], /404 for \/graphql, so Reqzen used \/graphql\//);
  assert.deepEqual(log, ['https://h.example.com/graphql', 'https://h.example.com/graphql/']);
});

test('the other direction works too: the slash is dropped when only the plain path answers', async () => {
  const { sendTo } = fakeSend(['/graphql']);
  const response = await withSlashFallback('https://h.example.com/graphql/', sendTo);
  assert.equal(response.status, 200);
  assert.equal(response.resolvedUrl, 'https://h.example.com/graphql');
});

test('the form that worked is tried first next time, so there is one request, and it falls back again if the server changes', async () => {
  let { sendTo, log } = fakeSend(['/graphql/']);
  await withSlashFallback('https://h.example.com/graphql', sendTo);
  log.length = 0;
  const again = await withSlashFallback('https://h.example.com/graphql', sendTo);
  assert.equal(again.status, 200);
  assert.deepEqual(log, ['https://h.example.com/graphql/']);
  ({ sendTo, log } = fakeSend(['/graphql']));
  const changed = await withSlashFallback('https://h.example.com/graphql', sendTo);
  assert.equal(changed.status, 200);
  assert.equal(changed.resolvedUrl, undefined);
  assert.deepEqual(log, ['https://h.example.com/graphql/', 'https://h.example.com/graphql']);
});

test('when both forms are 404 the answer for the address as typed is returned, once each, and nothing is remembered', async () => {
  const log = [];
  const typed = await withSlashFallback('https://h.example.com/graphql', async (url) => { log.push(url); return { status: 404, headers: {}, body: url }; });
  assert.equal(typed.status, 404);
  assert.equal(typed.body, 'https://h.example.com/graphql');
  assert.equal(log.length, 2);
  const typedSlash = await withSlashFallback('https://h.example.com/graphql/', async (url) => ({ status: 404, headers: {}, body: url }));
  assert.equal(typedSlash.body, 'https://h.example.com/graphql/');
});

test('a second form that is not 404 is returned even when it is an error such as 401', async () => {
  const response = await withSlashFallback('https://h.example.com/graphql', async (url) => (url.endsWith('/') ? { status: 401, headers: {}, body: '' } : { status: 404, headers: {}, body: '' }));
  assert.equal(response.status, 401);
  assert.equal(response.resolvedUrl, 'https://h.example.com/graphql/');
});

test('a network error on the retry returns the first 404; an abort is passed on', async () => {
  const failing = async (url) => { if (url.endsWith('/')) throw new Error('socket hang up'); return { status: 404, headers: {}, body: 'nf' }; };
  assert.equal((await withSlashFallback('https://h.example.com/graphql', failing)).status, 404);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => withSlashFallback('https://h.example.com/graphql', failing, { signal: controller.signal }), /socket hang up/);
});

test('an error on the first send is never retried', async () => {
  let calls = 0;
  await assert.rejects(() => withSlashFallback('https://h.example.com/graphql', async () => { calls += 1; throw new Error('ECONNREFUSED'); }), /ECONNREFUSED/);
  assert.equal(calls, 1);
});

test('different hosts and paths keep their own remembered form', async () => {
  await withSlashFallback('https://a.example.com/graphql', fakeSend(['/graphql/']).sendTo);
  const log = [];
  await withSlashFallback('https://b.example.com/graphql', fakeSend(['/graphql'], { log }).sendTo);
  assert.deepEqual(log, ['https://b.example.com/graphql']);
});

// createSender: the fallback is only on when asked for (GraphQL), and the final request, including POST body and headers, is sent as written.
function senderRun(slashFallback, serves) {
  const sent = [];
  const transport = {
    requestHeaders: (headers) => headers,
    send: async (request) => { sent.push(request); return { status: serves.includes(new URL(request.url).pathname) ? 200 : 404, headers: {}, body: '{"data":{}}' }; },
  };
  const run = { method: 'POST', url: 'https://h.example.com/graphql', token: '' };
  const prepared = { effectiveHeaders: { 'Content-Type': 'application/json' } };
  const send = runCore.createSender(run, prepared, { transport, slashFallback });
  return { send, sent };
}

test('createSender with the fallback resends the same POST body and headers to the other form', async () => {
  const { send, sent } = senderRun(true, ['/graphql/']);
  const res = await send('{"query":"{ a }"}');
  assert.equal(res.status, 200);
  assert.equal(sent.length, 2);
  assert.deepEqual(sent.map((r) => r.url), ['https://h.example.com/graphql', 'https://h.example.com/graphql/']);
  assert.ok(sent.every((r) => r.method === 'POST' && r.body === '{"query":"{ a }"}' && r.headers['Content-Type'] === 'application/json'));
  assert.equal(runCore.finishResponse(res, { token: '' }, { operation: null, effectiveHeaders: {}, production: false, started: Date.now() }).resolvedUrl, 'https://h.example.com/graphql/');
});

test('createSender without the fallback (REST) sends exactly one request, as before', async () => {
  const { send, sent } = senderRun(false, ['/graphql/']);
  const res = await send('{}');
  assert.equal(res.status, 404);
  assert.equal(sent.length, 1);
});
