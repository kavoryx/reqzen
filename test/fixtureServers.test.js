const test = require('node:test');
const assert = require('node:assert/strict');
const rest = require('./fixtures/servers/rest');
const graphql = require('./fixtures/servers/graphql');
const slow = require('./fixtures/servers/slow');
const failing = require('./fixtures/servers/failing');
const large = require('./fixtures/servers/large');
const { send } = require('../lib/httpRun');
const { classifyResult } = require('../lib/resultClassifier');

const call = async (running, method, path, body) => {
  const url = `${running.url}${path}`;
  return send({ method, url, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body || null, policy: { origin: running.url, allowPrivate: true } });
};

test('fixture servers bind to loopback on a free port and behave as documented', async () => {
  const servers = await Promise.all([rest.start(), graphql.start(), slow.start(), failing.start(), large.start()]);
  const [r, g, s, f, l] = servers;
  try {
    for (const x of servers) assert.match(x.url, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(new Set(servers.map((x) => x.port)).size, 5);
    assert.equal((await call(r, 'GET', '/gateway/health')).status, 200);
    assert.equal(JSON.parse((await call(r, 'GET', '/shop/v1/items')).body).items.length, 2);
    assert.equal((await call(r, 'GET', '/shop/v1/items/nope')).status, 404);
    assert.equal((await call(r, 'POST', '/shop/v1/items', '{"name":"x"}')).status, 201);
    assert.equal(r.requests.length, 4);

    const gql = async (query) => call(g, 'POST', '/graphql', JSON.stringify({ query }));
    const verdict = async (query) => { const res = await gql(query); return classifyResult({ protocol: 'graphql', status: res.status, body: res.body }).class; };
    assert.equal(await verdict('{ hello }'), 'success');
    assert.equal(await verdict('{ partial }'), 'partial');
    assert.equal(await verdict('{ failing }'), 'failed');

    const t = Date.now();
    assert.equal((await call(s, 'GET', '/?ms=200')).status, 200);
    assert.ok(Date.now() - t >= 190);
    assert.equal((await call(s, 'GET', '/?ms=Infinity')).status, 400);
    assert.equal((await call(s, 'GET', '/?ms=1.5')).status, 400);

    assert.equal((await call(f, 'GET', '/status/503')).status, 503);
    assert.equal((await call(f, 'GET', '/anything')).status, 500);
    await assert.rejects(call(f, 'GET', '/reset'));

    // A body over the 2 MB inline limit now arrives as a preview, with the whole response kept in a file.
    const big = await call(l, 'GET', '/');
    assert.equal(big.large.totalBytes, 3 * 1024 * 1024);
    assert.equal(big.body.length, 1024 * 1024);
    require('node:fs').unlinkSync(big.large.file);
    assert.equal((await call(l, 'GET', '/?bytes=Infinity')).status, 400);
    assert.equal((await call(l, 'GET', '/?bytes=1.5')).status, 400);
    assert.equal((await call(l, 'GET', '/?bytes=-1')).body.length, 1);
  } finally { await Promise.all(servers.map((x) => x.close())); }
});
