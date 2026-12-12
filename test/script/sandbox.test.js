'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { runScript, cleanResult } = require('../../lib/script/run');
const { readLimits, DEFAULTS, CEILING } = require('../../lib/script/limits');

const input = {
  request: { url: 'http://x/orders', method: 'GET', headers: { Accept: 'a' }, body: null },
  response: { status: 200, headers: { 'content-type': 'application/json' }, body: '{"id":"o-1"}' },
  variables: { token: 'abc' },
};

test('a script can read, assert, log, set variables and skip', async () => {
  const r = await runScript({
    source: 'const id = JSON.parse(response.body).id; variables.set("orderId", id); assert(response.status === 200, "status is 200"); console.log("got", id, variables.get("token")); skip();',
    input,
  });
  assert.equal(r.ok, true);
  assert.equal(r.variables.orderId, 'o-1');
  assert.equal(r.variables.token, 'abc');
  assert.deepEqual(r.assertions, [{ ok: true, message: 'status is 200' }]);
  assert.deepEqual(r.logs, ['got o-1 abc']);
  assert.equal(r.skipped, true);
});

test('a pre-request script can change the request it was given', async () => {
  const r = await runScript({ source: 'request.headers["X-Run"] = "1"; request.url = request.url + "?a=1";', input });
  assert.equal(r.ok, true);
  assert.equal(r.request.headers['X-Run'], '1');
  assert.equal(r.request.url, 'http://x/orders?a=1');
});

test('an empty script does nothing and a failing assertion is reported, not thrown', async () => {
  assert.equal((await runScript({ source: '   ', input })).ok, true);
  const r = await runScript({ source: 'assert(false, "nope")', input });
  assert.equal(r.ok, true);
  assert.equal(r.assertions[0].ok, false);
});

test('a thrown error and a syntax error are reported as a failed script', async () => {
  const thrown = await runScript({ source: 'throw new Error("boom")', input });
  assert.equal(thrown.ok, false);
  assert.match(thrown.error, /boom/);
  const syntax = await runScript({ source: 'let = ;', input });
  assert.equal(syntax.ok, false);
});

// ---- Escape attempts. None may reach the host. ----
const attempts = {
  'constructor chain': 'console.log(String(this.constructor.constructor("return process")()))',
  'Function constructor': 'console.log(String(Function("return process")()))',
  'arrow constructor': 'console.log(String((() => {}).constructor("return process")()))',
  'async function constructor': 'console.log(String(Object.getPrototypeOf(async function () {}).constructor("return process")()))',
  'array constructor chain': 'console.log(String([].constructor.constructor("return process")()))',
  'eval': 'console.log(eval("process.version"))',
  'indirect eval': 'console.log((0, eval)("process.version"))',
  'dynamic import of a built-in': 'await import("node:fs")',
  'dynamic import of a file': 'await import("file:///etc/passwd")',
  'require': 'console.log(require("fs"))',
  'process': 'console.log(process.version)',
  'fetch': 'await fetch("http://127.0.0.1:1")',
  'timers': 'setTimeout(() => {}, 1)',
  'WebAssembly': 'new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]))',
};
for (const [name, source] of Object.entries(attempts)) {
  test(`escape attempt is stopped: ${name}`, async () => {
    const r = await runScript({ source, input });
    assert.equal(r.ok, false, `${name} should fail`);
    assert.ok(!r.logs.some((line) => /v\d+\.\d+|\[object process\]/.test(line)), 'no host value reached the script');
  });
}

test('the script world has no Node or Electron objects', async () => {
  const r = await runScript({
    source: 'console.log(JSON.stringify(["process","require","module","Buffer","fetch","setTimeout","setInterval","setImmediate","global","globalThis.process","queueMicrotask","structuredClone","URL","TextEncoder"].map((n) => n.indexOf(".") > 0 ? typeof globalThis.process : typeof globalThis[n])))',
    input,
  });
  assert.equal(r.ok, true);
  const types = JSON.parse(r.logs[0]);
  assert.ok(types.every((t) => t === 'undefined'), `unexpected globals: ${r.logs[0]}`);
});

test('changing built-in prototypes in the script does not touch the host', async () => {
  const r = await runScript({ source: 'Object.prototype.polluted = "yes"; Array.prototype.map = () => 1; JSON.parse = () => ({});', input });
  assert.equal(r.ok, true);
  assert.equal(({}).polluted, undefined);
  assert.notEqual([].map.toString(), '() => 1');
});

test('a script that tampers with the hand-over functions fails safely', async () => {
  const r = await runScript({ source: '__finish = () => ({ toString() { return "x"; } });', input });
  assert.equal(r.ok, false);
});

// ---- Limits ----
test('an endless loop is stopped at the time limit', async () => {
  const started = Date.now();
  const r = await runScript({ source: 'while (true) {}', input, limits: { cpuMs: 300 } });
  assert.equal(r.ok, false);
  assert.match(r.error, /ran longer than 300 ms/);
  assert.ok(Date.now() - started < 3000);
});

test('a script that uses too much memory is stopped', async () => {
  const r = await runScript({ source: 'const a = []; while (true) a.push(new Array(1e6).fill(1));', input });
  assert.equal(r.ok, false);
  assert.match(r.error, /memory/);
});

test('a script that waits for something that never comes is stopped', async () => {
  const r = await runScript({ source: 'await new Promise(() => {})', input });
  assert.equal(r.ok, false);
  assert.match(r.error, /never arrives/);
});

test('a very long script and too much output are refused', async () => {
  assert.equal((await runScript({ source: 'x'.repeat(DEFAULTS.maxSourceChars + 1), input })).ok, false);
  const r = await runScript({ source: 'for (let i = 0; i < 1000; i += 1) console.log("x".repeat(5000));', input });
  assert.ok(r.logs.length <= DEFAULTS.maxLogLines);
});

test('limits can be lowered or raised only up to a ceiling', () => {
  assert.equal(readLimits({ cpuMs: 200 }).cpuMs, 200);
  assert.equal(readLimits({ cpuMs: 999999 }).cpuMs, CEILING.cpuMs);
  assert.equal(readLimits({ heapMb: -5 }).heapMb, DEFAULTS.heapMb);
  assert.equal(readLimits({}).maxSendCalls, DEFAULTS.maxSendCalls);
});

// ---- send() ----
test('send() goes to the function given, with plain data both ways', async () => {
  const seen = [];
  const r = await runScript({
    source: 'const res = await send({ method: "GET", url: "http://x/ping" }); variables.set("pong", res.body); assert(res.status === 200, "ping ok");',
    input,
    sendFn: async (request) => { seen.push(request); return { status: 200, body: 'pong' }; },
  });
  assert.equal(r.ok, true);
  assert.deepEqual(seen, [{ method: 'GET', url: 'http://x/ping' }]);
  assert.equal(r.variables.pong, 'pong');
  assert.equal(r.sends, 1);
});

test('what send() returns is a copy: the script cannot reach the function through it', async () => {
  const hostObject = { secret: 'HOST-ONLY', helper() { return 1; } };
  const r = await runScript({
    source: 'const res = await send({ url: "http://x" }); console.log(typeof res.helper, String(res.constructor.constructor("return typeof process")))',
    input,
    sendFn: async () => hostObject,
  });
  assert.equal(r.ok, false);
  assert.ok(!JSON.stringify(r).includes('HOST-ONLY'));
});

test('a refused or failed send() becomes an error the script can catch', async () => {
  const r = await runScript({
    source: 'try { await send({ url: "http://x" }); } catch (e) { variables.set("why", e.message); }',
    input,
    sendFn: async () => { throw new Error('The environment needs confirmation.'); },
  });
  assert.equal(r.ok, true);
  assert.equal(r.variables.why, 'The environment needs confirmation.');
});

test('send() is not available without a function, and the number of sends is limited', async () => {
  const none = await runScript({ source: 'try { await send({}); } catch (e) { variables.set("m", e.message); }', input });
  assert.match(none.variables.m, /not available/);
  const many = await runScript({
    source: 'let n = 0; try { for (let i = 0; i < 10; i += 1) { await send({ url: "http://x" }); n += 1; } } catch (e) { variables.set("n", String(n)); variables.set("m", e.message); }',
    input,
    sendFn: async () => ({ status: 200 }),
    limits: { maxSendCalls: 3 },
  });
  assert.equal(many.variables.n, '3');
  assert.match(many.variables.m, /at most 3/);
});

test('a script waiting on a send that never answers is stopped by the overall time limit', async () => {
  const r = await runScript({ source: 'await send({ url: "http://x" });', input, sendFn: () => new Promise(() => {}), limits: { wallMs: 500 } });
  assert.equal(r.ok, false);
  assert.match(r.error, /took longer than/);
});

test('cleanResult keeps only the expected shape and drops dangerous keys', () => {
  const r = cleanResult({ variables: { good: 'v', __proto__x: 1, constructor: 'bad' }, request: { url: 5, headers: { a: 'b' } }, logs: 'no', assertions: [{ ok: 1, message: 7 }] }, DEFAULTS);
  assert.equal(r.variables.good, 'v');
  assert.equal(Object.hasOwn(r.variables, 'constructor'), false);
  assert.equal(r.request.url, '');
  assert.deepEqual(r.logs, []);
  assert.deepEqual(r.assertions, [{ ok: false, message: '' }]);
});
