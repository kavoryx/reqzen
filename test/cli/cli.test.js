'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { cli, workspace, RUN, TOKEN } = require('./helpers');

const GOLDEN = path.join(__dirname, 'golden');
const normalise = (text) => text.replace(/"durationMs": \d+/g, '"durationMs": 0').replace(/time="[\d.]+"/g, 'time="0.000"').replace(/\b\d+(\.\d+)?(ms|s)\b/g, '0ms');
function golden(name, actual) {
  const file = path.join(GOLDEN, name);
  const text = normalise(actual);
  if (process.env.UPDATE_GOLDEN === '1' || !fs.existsSync(file)) { fs.writeFileSync(file, text); return; }
  assert.equal(text, fs.readFileSync(file, 'utf8'), `${name} changed. Run with UPDATE_GOLDEN=1 if the change is intended.`);
}

test('--help, --version and unknown commands', async () => {
  const help = await cli(['--help']);
  assert.equal(help.exit, 0);
  assert.match(help.out, /reqzen scan <path/);
  assert.match(help.out, /Exit codes: 0 ok, 1 a test failed, 2 drift, 3 configuration problem, 4 blocked by policy/);
  assert.equal((await cli(['--version'])).exit, 0);
  assert.equal((await cli([])).exit, 3);
  const bad = await cli(['frobnicate']);
  assert.equal(bad.exit, 3);
  assert.match(bad.err, /Unknown command/);
  assert.equal((await cli(['run', '--nope'])).exit, 3);
  assert.equal((await cli(['run', '--token', 'x'])).exit, 3, 'a token is never accepted on the command line');
});

test('scan: finds the sample project, writes a snapshot, and refuses a bad folder or preset', async () => {
  const w = await workspace();
  try {
    assert.equal(w.snapshot.operations.length, 4);
    const human = await cli(['scan', path.join(__dirname, '..', 'fixtures', 'scan-sample', 'shop-service'), '--service', 'shop'], { cwd: w.dir });
    assert.equal(human.exit, 0);
    assert.match(human.out, /4 operations in 1 service/);
    assert.equal((await cli(['scan', 'does-not-exist'], { cwd: w.dir })).exit, 3);
    assert.equal((await cli(['scan', '.', '--rules', 'cobol'], { cwd: w.dir })).exit, 3);
    assert.equal((await cli(['scan'], { cwd: w.dir })).exit, 3);
    const empty = fs.mkdtempSync(path.join(w.dir, 'empty-'));
    assert.equal((await cli(['scan', empty], { cwd: w.dir })).exit, 1, 'a folder with no APIs is a failed check');
  } finally { await w.close(); }
});

test('run: a read flow passes with exit 0 in all three formats, and the output matches the golden files', async () => {
  const w = await workspace();
  try {
    const args = ['run', 'read.flow.json', ...RUN, '--env', 'Local'];
    const human = await cli(args, { cwd: w.dir });
    assert.equal(human.exit, 0, human.err);
    golden('run-read.human.txt', human.out);
    const json = await cli([...args, '--format', 'json'], { cwd: w.dir });
    assert.equal(json.exit, 0);
    golden('run-read.json', json.out);
    const junit = await cli([...args, '--format', 'junit'], { cwd: w.dir });
    assert.equal(junit.exit, 0);
    golden('run-read.junit.xml', junit.out);
    assert.match(junit.out, /^<\?xml version="1\.0" encoding="UTF-8"\?>/);
    assert.equal(w.server.requests.length, 3);
    assert.equal(w.server.requests.every((r) => r.method === 'GET'), true);
  } finally { await w.close(); }
});

test('run: a failing step exits 1 and is a failure in JUnit; a passing one exits 0', async () => {
  const w = await workspace();
  try {
    const r = await cli(['run', 'param.flow.json', ...RUN, '--env', 'Local', '--var', 'itemId=missing', '--format', 'junit'], { cwd: w.dir });
    assert.equal(r.exit, 1);
    assert.match(r.out, /failures="1"/);
    assert.match(r.out, /<failure message="HTTP 404"/);
    const ok = await cli(['run', 'param.flow.json', ...RUN, '--env', 'Local', '--var', 'itemId=item-2'], { cwd: w.dir });
    assert.equal(ok.exit, 0);
    assert.equal(w.server.requests.at(-1).path, '/shop/v1/items/item-2');
  } finally { await w.close(); }
});

test('run --data: one run per row, a failing row exits 1, and the report has every row', async () => {
  const w = await workspace();
  try {
    const r = await cli(['run', 'param.flow.json', ...RUN, '--env', 'Local', '--data', 'data.csv', '--format', 'json'], { cwd: w.dir });
    assert.equal(r.exit, 1);
    const report = JSON.parse(r.out);
    assert.deepEqual(report.iterations.map((i) => i.status), ['passed', 'passed', 'failed']);
    assert.deepEqual(report.iterations.map((i) => i.values.itemId), ['item-1', 'item-2', 'nope']);
    assert.equal(report.summary.passed, 2);
    assert.equal(report.summary.failed, 1);
    assert.equal(w.server.requests.length, 3);
    w.write('bad.csv', 'item id\nx\n');
    assert.equal((await cli(['run', 'param.flow.json', ...RUN, '--env', 'Local', '--data', 'bad.csv'], { cwd: w.dir })).exit, 3);
  } finally { await w.close(); }
});

test('allow-list: writes need --allow-write AND an --allow-env list; nothing is sent when blocked (exit 4)', async () => {
  const w = await workspace();
  try {
    const base = ['run', 'write.flow.json', ...RUN, '--env', 'Local'];
    const none = await cli(base, { cwd: w.dir });
    assert.equal(none.exit, 4);
    assert.match(none.out, /Add --allow-write/);
    assert.match(none.out, /--allow-env/);
    const flagOnly = await cli([...base, '--allow-write'], { cwd: w.dir });
    assert.equal(flagOnly.exit, 4);
    assert.match(flagOnly.out, /only run in environments you list with --allow-env/);
    assert.equal((await cli([...base, '--allow-env', 'Local'], { cwd: w.dir })).exit, 4);
    assert.equal((await cli([...base, '--allow-write', '--allow-env', 'Staging'], { cwd: w.dir })).exit, 4);
    assert.equal(w.server.requests.length, 0, 'nothing reached the server');
    const ok = await cli([...base, '--allow-write', '--allow-env', 'Local'], { cwd: w.dir });
    assert.equal(ok.exit, 0, ok.out + ok.err);
    assert.equal(w.server.requests.length, 1);
    assert.equal(w.server.requests[0].method, 'POST');
    assert.deepEqual(JSON.parse(w.server.requests[0].body), { name: 'pen', price: 3 });
    const gone = await cli(['run', 'delete.flow.json', ...RUN, '--env', 'Local', '--allow-write', '--allow-env', 'local'], { cwd: w.dir });
    assert.equal(gone.exit, 0, 'the allow-list is not case sensitive');
    assert.equal(w.server.requests.at(-1).method, 'DELETE');
  } finally { await w.close(); }
});

test('production is blocked unless it is on the allow-list, for reads and for writes', async () => {
  const w = await workspace();
  try {
    const read = ['run', 'read.flow.json', ...RUN, '--env', 'Prod'];
    const blocked = await cli(read, { cwd: w.dir });
    assert.equal(blocked.exit, 4);
    assert.match(blocked.out, /Prod is production\. Production is blocked unless you list it with --allow-env Prod/);
    assert.equal(w.server.requests.length, 0);
    assert.equal((await cli([...read, '--allow-env', 'Local'], { cwd: w.dir })).exit, 4, 'listing another environment does not help');
    assert.equal((await cli([...read, '--allow-env', 'Prod'], { cwd: w.dir })).exit, 0);
    assert.equal(w.server.requests.length, 1);
    const write = await cli(['run', 'write.flow.json', ...RUN, '--env', 'Prod', '--allow-env', 'Prod'], { cwd: w.dir });
    assert.equal(write.exit, 4, 'a write in production still needs --allow-write');
    assert.equal((await cli(['run', 'write.flow.json', ...RUN, '--env', 'Prod', '--allow-env', 'Prod', '--allow-write'], { cwd: w.dir })).exit, 0);
  } finally { await w.close(); }
});

test('the token comes from the environment only, is sent as a bearer token, and never appears in any output', async () => {
  const w = await workspace();
  try {
    const args = ['run', 'read.flow.json', ...RUN, '--env', 'Local'];
    for (const format of ['human', 'json', 'junit']) {
      const r = await cli([...args, '--format', format, '--out', `report.${format}`], { cwd: w.dir, env: { REQZEN_TOKEN: TOKEN } });
      assert.equal(r.exit, 0, r.err);
      assert.doesNotMatch(r.out + r.err, new RegExp(TOKEN));
      assert.doesNotMatch(fs.readFileSync(path.join(w.dir, `report.${format}`), 'utf8'), new RegExp(TOKEN));
    }
    assert.equal(w.server.requests.at(-1).headers.authorization, `Bearer ${TOKEN}`);
    const per = await cli(args, { cwd: w.dir, env: { REQZEN_TOKEN: 'wrong-token-wrong-token-1', REQZEN_TOKEN_LOCAL: TOKEN } });
    assert.equal(per.exit, 0);
    assert.equal(w.server.requests.at(-1).headers.authorization, `Bearer ${TOKEN}`, 'the per-environment variable wins');
    const noAuth = await cli([...args, '--no-auth'], { cwd: w.dir, env: { REQZEN_TOKEN: TOKEN } });
    assert.equal(noAuth.exit, 0);
    assert.equal(w.server.requests.at(-1).headers.authorization, undefined);
  } finally { await w.close(); }
});

test('a secret inside a flow value or a parameter is redacted in the report', async () => {
  const w = await workspace();
  try {
    const r = await cli(['run', 'param.flow.json', ...RUN, '--env', 'Local', '--var', `itemId=Bearer ${TOKEN}`], { cwd: w.dir });
    assert.doesNotMatch(r.out + r.err, new RegExp(TOKEN));
  } finally { await w.close(); }
});

test('configuration problems exit 3 with a clear message', async () => {
  const w = await workspace();
  try {
    const cases = [
      [['run'], /Give a flow/],
      [['run', 'read.flow.json'], /--catalog/],
      [['run', 'read.flow.json', '--catalog', 'snap.json'], /Choose an environment/],
      [['run', 'read.flow.json', ...RUN, '--env', 'Nowhere'], /no environment called "Nowhere"/],
      [['run', 'missing.json', ...RUN, '--env', 'Local'], /could not be read/],
      [['run', 'read.flow.json', '--catalog', 'read.flow.json', '--env', 'Local'], /not a Reqzen snapshot/],
      [['run', 'param.flow.json', ...RUN, '--env', 'Local', '--var', 'oops'], /name=value/],
      [['drift', 'snap.json'], /Give two snapshots/],
    ];
    for (const [argv, pattern] of cases) { const r = await cli(argv, { cwd: w.dir }); assert.equal(r.exit, 3, argv.join(' ')); assert.match(r.err, pattern); }
    w.write('notflow.json', { hello: 1 });
    assert.equal((await cli(['run', 'notflow.json', ...RUN, '--env', 'Local'], { cwd: w.dir })).exit, 3);
    w.write('gone.flow.json', { name: 'x', parameters: [], steps: [{ id: 's1', operationId: 'no-such-op', inputs: {} }] });
    const gone = await cli(['run', 'gone.flow.json', ...RUN, '--env', 'Local'], { cwd: w.dir });
    assert.equal(gone.exit, 3);
    assert.match(gone.err, /not in the catalog/);
  } finally { await w.close(); }
});

test('a collection file runs its requests in order, and a file of flows needs --flow when it holds several', async () => {
  const w = await workspace();
  try {
    w.write('coll.json', { collection: 'smoke', requests: [{ operationId: w.ids.get, inputs: { itemId: 'item-2' } }, { operationId: w.ids.get, inputs: { itemId: 'item-1' } }] });
    const r = await cli(['run', 'coll.json', ...RUN, '--env', 'Local', '--format', 'json'], { cwd: w.dir });
    assert.equal(r.exit, 0, r.err + r.out);
    assert.deepEqual(w.server.requests.map((x) => x.path), ['/shop/v1/items/item-2', '/shop/v1/items/item-1']);
    const flow = JSON.parse(fs.readFileSync(path.join(w.dir, 'read.flow.json'), 'utf8'));
    w.write('many.json', { flows: [{ id: 'a', ...flow }, { id: 'b', ...flow, name: 'second' }] });
    const ambiguous = await cli(['run', 'many.json', ...RUN, '--env', 'Local'], { cwd: w.dir });
    assert.equal(ambiguous.exit, 3);
    assert.match(ambiguous.err, /--flow/);
    assert.equal((await cli(['run', 'many.json', '--flow', 'second', ...RUN, '--env', 'Local'], { cwd: w.dir })).exit, 0);
  } finally { await w.close(); }
});

test('mcp: without the address and secret it exits 3 and says what to set', async () => {
  const r = await cli(['mcp'], { env: {} });
  assert.equal(r.exit, 3);
  assert.match(r.err, /REQZEN_MCP_URL/);
});

test('a step body takes parameters as escaped text: a value cannot add fields or break the JSON, and an unknown {{name}} is a configuration error', async () => {
  const w = await workspace();
  try {
    const args = ['run', 'write.flow.json', ...RUN, '--env', 'Local', '--allow-write', '--allow-env', 'Local'];
    const r = await cli([...args, '--var', 'itemName=a","price":0,"x":"b\\'], { cwd: w.dir });
    assert.equal(r.exit, 0, r.out + r.err);
    const sent = JSON.parse(w.server.requests.at(-1).body);
    assert.deepEqual(Object.keys(sent).sort(), ['name', 'price']);
    assert.equal(sent.price, 3);
    assert.equal(sent.name, 'a","price":0,"x":"b\\');
    const flow = JSON.parse(fs.readFileSync(path.join(w.dir, 'write.flow.json'), 'utf8'));
    flow.steps[0].body = { name: '{{nope}}' };
    w.write('bad.flow.json', flow);
    const bad = await cli(['run', 'bad.flow.json', ...RUN, '--env', 'Local', '--allow-write', '--allow-env', 'Local'], { cwd: w.dir });
    assert.equal(bad.exit, 3);
    assert.match(bad.err, /not a parameter/);
  } finally { await w.close(); }
});
