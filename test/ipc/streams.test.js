// The streams IPC (S62, S63) through the real main process: policy, confirmations and the whole life of a call.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadMain } = require('../helpers/loadMain');
const { start, reflectionService, PROTO } = require('../fixtures/servers/grpc');
const { buildSchema } = require('../../lib/grpc/proto');

const wait = async (fn, ms = 6000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)); } };

async function setup(t, { reflect = false } = {}) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-ipc-'));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const app = await loadMain({ userData });
  const fixture = await start(reflect ? { reflection: reflectionService({ schema: buildSchema({ 'shop.proto': PROTO }) }) } : {});
  t.after(() => fixture.close());
  const env = async (name, baseUrl, production = false) => {
    const saved = await app.call('env:save', { name, baseUrl, production, enabled: true });
    return saved.yours.find((e) => e.name === name).id;
  };
  const loaded = await app.call('grpc:load', { files: { 'shop.proto': PROTO } });
  assert.equal(loaded.ok, true);
  const call = (environmentId, environmentName, extra = {}) => ({
    protocol: 'grpc', url: fixture.url, environmentId, environmentName, schemaId: loaded.schemaId, service: 'demo.v1.Shop', rpc: 'GetItem', message: '{"id":"item-1"}', noAuth: true, callClass: 'read', ...extra,
  });
  const finished = async (id) => wait(async () => { const p = await app.call('stream:poll', { id, since: 0, limit: 500 }); return p.state === 'closed' ? p : null; });
  return { app, fixture, env, loaded, call, finished };
}

test('a schema from .proto text lists its services, with the kind of each method, the assumed class and a starting message', async (t) => {
  const { app, loaded } = await setup(t);
  assert.deepEqual(loaded.services.map((s) => s.name), ['demo.v1.Shop']);
  const methods = Object.fromEntries(loaded.services[0].methods.map((m) => [m.name, [m.kind, m.callClass]]));
  assert.deepEqual(methods.GetItem, ['unary', 'read']);
  assert.deepEqual(methods.ListItems, ['server-stream', 'read']);
  assert.deepEqual(methods.PutItems, ['client-stream', 'write']);
  assert.deepEqual(methods.Chat, ['bidirectional', 'write']);
  assert.deepEqual(methods.DeleteItem, ['unary', 'write']);
  assert.deepEqual(loaded.services[0].methods[0].template, { id: '' });
  const bad = await app.call('grpc:load', { files: { 'x.proto': 'message M { int32 = 1; }' } });
  assert.equal(bad.ok, false);
  assert.match(bad.problems.join(' '), /x\.proto:1/);
  assert.equal((await app.call('grpc:load', { files: {} })).ok, false);
});

test('a read call runs through the guarded path from start to status OK', async (t) => {
  const { app, env, call, finished, fixture } = await setup(t);
  const id = await env('Local', fixture.url);
  const opened = await app.call('stream:open', call(id, 'Local'));
  assert.equal(opened.ok, true, JSON.stringify(opened));
  const done = await finished(opened.id);
  assert.deepEqual(done.events.filter((e) => e.type === 'message').map((e) => JSON.parse(e.data).id), ['item-1']);
  assert.deepEqual([done.events.at(-1).code, done.events.at(-1).clean], [0, true]);
  assert.equal(done.events.some((e) => e.type === 'sent'), true);
});

test('a write call to a protected environment needs the name typed, and nothing is sent before that', async (t) => {
  const { app, env, call, finished, fixture } = await setup(t);
  const id = await env('Protected', fixture.url, true);
  const before = fixture.requests.length;
  const refused = await app.call('stream:open', call(id, 'Protected', { rpc: 'DeleteItem', callClass: 'write' }));
  assert.equal(refused.ok, false);
  assert.match(refused.problems[0], /Type the environment name exactly to confirm: Protected/);
  assert.equal(fixture.requests.length, before);
  const reads = await app.call('stream:open', call(id, 'Protected'));
  assert.equal(reads.ok, true, 'a read call on a protected environment does not ask');
  await finished(reads.id);
  const allowed = await app.call('stream:open', call(id, 'Protected', { rpc: 'DeleteItem', callClass: 'write', confirmEnvironment: 'Protected' }));
  assert.equal(allowed.ok, true);
  assert.equal((await finished(allowed.id)).events.at(-1).code, 0);
});

test('an address outside the environment, a missing schema and an unknown method are refused with plain reasons', async (t) => {
  const { app, env, call, fixture } = await setup(t);
  const id = await env('Local', fixture.url);
  const outside = await app.call('stream:open', call(id, 'Local', { url: 'http://127.0.0.1:9' }));
  assert.match(outside.problems.join(' '), /must use the selected environment origin/);
  assert.match((await app.call('stream:open', call(id, 'Local', { schemaId: 'schema-nope' }))).problems[0], /Load a \.proto file/);
  assert.match((await app.call('stream:open', call(id, 'Local', { rpc: 'Nope' }))).problems[0], /Choose a method/);
  assert.match((await app.call('stream:open', call(id, 'Local', { message: '{oops' }))).problems[0], /not valid JSON/);
  assert.match((await app.call('stream:open', call(id, 'Local', { metadata: { 'grpc-x': '1' } }))).problems[0], /reserved/);
  assert.match((await app.call('stream:open', call(id, 'Local', { environmentName: 'Other' }))).problems.join(' '), /environment changed|Choose an enabled/);
});

test('a credential over plain http asks first, and then goes only as metadata', async (t) => {
  const { app, env, call, finished, fixture } = await setup(t);
  const id = await env('Local', fixture.url);
  const asks = await app.call('stream:open', call(id, 'Local', { noAuth: false, token: 'FAKE-GRPC-TOKEN' }));
  assert.match(asks.problems[0], /unencrypted HTTP/);
  assert.equal(fixture.requests.length, 0);
  const sent = await app.call('stream:open', call(id, 'Local', { noAuth: false, token: 'FAKE-GRPC-TOKEN', confirmInsecure: true }));
  assert.equal(sent.ok, true, JSON.stringify(sent));
  await finished(sent.id);
  assert.equal(fixture.requests.at(-1).headers.authorization, 'Bearer FAKE-GRPC-TOKEN');
});

test('a client-streaming call takes more messages, finishes on request, and a read-only event stream refuses messages', async (t) => {
  const { app, env, call, finished, fixture } = await setup(t);
  const id = await env('Local', fixture.url);
  const opened = await app.call('stream:open', call(id, 'Local', { rpc: 'PutItems', callClass: 'write', message: '{"name":"one"}' }));
  assert.equal(opened.ok, true, JSON.stringify(opened));
  await wait(async () => (await app.call('stream:poll', { id: opened.id })).state === 'open');
  assert.equal((await app.call('stream:send', { id: opened.id, data: '{"name":"two"}' })).ok, true);
  assert.match((await app.call('stream:send', { id: opened.id, data: '{"name": 5}' })).problems[0], /request message is not valid/);
  assert.equal((await app.call('stream:end', opened.id)).ok, true);
  const done = await finished(opened.id);
  assert.deepEqual(done.events.filter((e) => e.type === 'message').map((e) => JSON.parse(e.data)), [{ received: 2, names: 'one,two' }]);
  assert.equal(done.sent, 1);
});

test('Stop ends a running call and the page can export what was kept', async (t) => {
  const { app, env, call, finished, fixture } = await setup(t);
  const id = await env('Local', fixture.url);
  const opened = await app.call('stream:open', call(id, 'Local', { rpc: 'SlowCall', deadlineMs: 20000 }));
  await wait(async () => (await app.call('stream:poll', { id: opened.id })).state === 'open');
  assert.equal((await app.call('stream:stop', opened.id)).ok, true);
  const done = await finished(opened.id);
  assert.deepEqual([done.events.at(-1).by, done.events.at(-1).code], ['user', 1]);
  assert.equal((await app.call('stream:release', opened.id)).ok, true);
  assert.equal((await app.call('stream:poll', { id: opened.id })).gone, true);
});

test('reflection finds the schema without a .proto file, as a read that obeys the environment', async (t) => {
  const { app, env, fixture } = await setup(t, { reflect: true });
  const id = await env('Local', fixture.url);
  const found = await app.call('grpc:reflect', { url: fixture.url, environmentId: id, environmentName: 'Local', noAuth: true });
  assert.equal(found.ok, true, JSON.stringify(found));
  assert.equal(found.source, 'reflection');
  assert.deepEqual(found.services.map((s) => s.name), ['demo.v1.Shop']);
  assert.equal(found.services[0].methods.length, 7);
  const outside = await app.call('grpc:reflect', { url: 'http://127.0.0.1:9', environmentId: id, environmentName: 'Local', noAuth: true });
  assert.match(outside.problems.join(' '), /must use the selected environment origin/);
});

test('without the protocols flag every stream channel says so', async (t) => {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-ipc-'));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const before = process.env.REQZEN_FLAGS;
  process.env.REQZEN_FLAGS = 'protocols=off';
  t.after(() => { if (before === undefined) delete process.env.REQZEN_FLAGS; else process.env.REQZEN_FLAGS = before; });
  const app = await loadMain({ userData });
  assert.deepEqual(await app.call('stream:status'), { ok: true, enabled: false });
  assert.equal((await app.call('stream:open', { protocol: 'sse', url: 'http://x.test', environmentId: 'e', environmentName: 'e' })).ok, false);
  assert.equal((await app.call('grpc:load', { files: { 'a.proto': 'syntax = "proto3";' } })).ok, false);
});

// ----- GraphQL subscriptions (S64) -----
const subs = require('../fixtures/servers/subscriptions');
async function subsetup(t, { production = false } = {}) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-ipc-'));
  t.after(() => fs.rmSync(userData, { recursive: true, force: true }));
  const app = await loadMain({ userData });
  const fixture = await subs.start();
  t.after(() => fixture.close());
  const saved = await app.call('env:save', { name: 'Subs', baseUrl: fixture.url, production, enabled: true });
  const id = saved.yours.find((e) => e.name === 'Subs').id;
  const open = (extra = {}) => app.call('stream:open', {
    protocol: 'subscription', transport: 'websocket', url: `${fixture.url.replace('http:', 'ws:')}/graphql`, environmentId: id, environmentName: 'Subs', noAuth: true,
    query: 'subscription Count { counter }', ...extra,
  });
  const finished = async (sid) => wait(async () => { const p = await app.call('stream:poll', { id: sid, since: 0, limit: 500 }); return p.state === 'closed' ? p : null; });
  return { app, fixture, open, finished };
}

test('a subscription runs through the guarded path in both forms, and results are shown as they arrive', async (t) => {
  const { app, fixture, open, finished } = await subsetup(t);
  const a = await open();
  assert.equal(a.ok, true, JSON.stringify(a));
  const doneA = await finished(a.id);
  assert.deepEqual(doneA.events.filter((e) => e.type === 'message').map((e) => JSON.parse(e.data).data.counter), [1, 2, 3]);
  assert.equal(doneA.events.at(-1).clean, true);
  assert.equal(doneA.sent, 0);
  const b = await open({ transport: 'sse', url: `${fixture.url}/graphql/stream`, variables: '{"from": 4}' });
  assert.equal(b.ok, true, JSON.stringify(b));
  const doneB = await finished(b.id);
  assert.equal(doneB.events.filter((e) => e.type === 'message').length, 3);
  assert.deepEqual(fixture.subscribed.filter((s) => s.transport === 'sse').pop().payload.variables, { from: 4 });
  assert.match((await app.call('stream:send', { id: a.id, data: 'x' })).problems[0], /only receives/);
});

test('only a subscription can be started: queries, mutations and mixed documents are refused before any connection', async (t) => {
  const { open, fixture } = await subsetup(t);
  for (const query of ['query { counter }', 'mutation { reset }', '{ counter }', 'subscription { a } mutation { b }', 'subscription {', '']) {
    const reply = await open({ query });
    assert.equal(reply.ok, false, query);
    assert.match(reply.problems[0], /Only a subscription can be started here|Enter a subscription/);
  }
  assert.equal(fixture.requests.length, 0);
  assert.match((await open({ variables: '{oops' })).problems[0], /variables are not valid JSON/);
  assert.match((await open({ variables: [1] })).problems[0], /variables must be a JSON object/);
  assert.match((await open({ connectionParams: { a: 5 } })).problems[0], /Connection parameters/);
  assert.equal(fixture.requests.length, 0);
});

test('the address scheme follows the chosen form, and a different origin is refused', async (t) => {
  const { open, finished, fixture } = await subsetup(t);
  const viaHttp = await open({ url: `${fixture.url}/graphql` });
  assert.equal(viaHttp.ok, true, JSON.stringify(viaHttp));
  assert.equal((await finished(viaHttp.id)).events.at(-1).clean, true);
  const other = await open({ url: 'ws://127.0.0.1:9/graphql' });
  assert.match(other.problems.join(' '), /must use the selected environment origin/);
  assert.match((await open({ url: 'ftp://x.test/graphql' })).problems[0], /must start with/);
});

test('connection parameters count as a credential over plain http, are sent only in connection_init, and are masked if echoed', async (t) => {
  const { open, finished, fixture } = await subsetup(t);
  const asks = await open({ url: `${fixture.url.replace('http:', 'ws:')}/graphql/auth`, connectionParams: { token: subs.SECRET } });
  assert.match(asks.problems[0], /unencrypted HTTP/);
  assert.equal(fixture.requests.length, 0);
  const sent = await open({ url: `${fixture.url.replace('http:', 'ws:')}/graphql/auth`, connectionParams: { token: subs.SECRET }, confirmInsecure: true });
  assert.equal(sent.ok, true, JSON.stringify(sent));
  assert.equal((await finished(sent.id)).events.at(-1).clean, true);
  assert.equal(fixture.subscribed.filter((s) => s.path === '/graphql/auth').pop().params.token, subs.SECRET);
  assert.equal(fixture.requests.every((r) => !JSON.stringify(r.headers || {}).includes(subs.SECRET) && !String(r.query || '').includes(subs.SECRET)), true);
});

test('a subscription is a read: a protected environment does not ask, and Stop ends a running one', async (t) => {
  const { app, open, finished } = await subsetup(t, { production: true });
  const running = await open({ query: 'subscription { ticks }' });
  assert.equal(running.ok, true, JSON.stringify(running));
  await wait(async () => (await app.call('stream:poll', { id: running.id })).received >= 2);
  assert.equal((await app.call('stream:stop', running.id)).ok, true);
  const done = await finished(running.id);
  assert.deepEqual([done.events.at(-1).by, done.events.at(-1).clean], ['user', true]);
});
