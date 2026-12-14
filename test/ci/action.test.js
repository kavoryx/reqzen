'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { act, fakeGithub, workspace, TOKEN } = require('./helpers');
const lib = require('../../ci/action/lib');

const OTHER_GITHUB_TOKEN = ['ghs', 'another-test-token'].join('_');
const FLOW = { flow: 'read.flow.json', 'env-file': 'envs.json', environment: 'Local', catalog: 'snap.json' };
const PR = { pull_request: { number: 7 } };

test('a passing flow: exit 0, JSON and JUnit reports, a job summary, outputs, and the flow ran once', async () => {
  const w = await workspace();
  try {
    const r = await act(w, FLOW);
    assert.equal(r.exit, 0, r.log);
    assert.equal(r.outputs['exit-code'], '0');
    assert.equal(r.outputs.passed, '1');
    assert.equal(r.outputs.failed, '0');
    assert.match(r.read(path.join(r.dir, 'reqzen-report', 'run.junit.xml')), /<testsuite name="read item" tests="1" failures="0"/);
    assert.equal(JSON.parse(r.read(path.join(r.dir, 'reqzen-report', 'run.json'))).summary.passed, 1);
    assert.match(r.jobSummary, /## Reqzen: Passed/);
    assert.match(r.jobSummary, /\| s1 GET \/shop\/v1\/items\/\{itemId\} \| Passed \| 200 \|/);
    assert.equal(w.server.requests.length, 1, 'the flow is sent once; the JUnit file is made from the JSON report');
    assert.match(r.log, /Reqzen: passed\./);
  } finally { await w.close(); }
});

test('a failing step exits 1 and says which step; a blocked write exits 4 and sends nothing; a bad flow file exits 3', async () => {
  const w = await workspace();
  try {
    const failed = await act(w, { ...FLOW, flow: 'param.flow.json' }, { env: {} });
    assert.equal(failed.exit, 0, 'the default itemId exists');
    w.write('missing.csv', 'itemId\nnope\n');
    const bad = await act(w, { ...FLOW, flow: 'param.flow.json', data: 'missing.csv' });
    assert.equal(bad.exit, 1);
    assert.match(bad.jobSummary, /## Reqzen: Failed/);
    assert.match(bad.jobSummary, /Failed \| 404 \| HTTP 404/);
    const before = w.server.requests.length;
    const blocked = await act(w, { ...FLOW, flow: 'write.flow.json' });
    assert.equal(blocked.exit, 4);
    assert.match(blocked.jobSummary, /Blocked by policy/);
    assert.match(blocked.jobSummary, /allow-write/);
    assert.equal(w.server.requests.length, before, 'nothing was sent');
    const allowed = await act(w, { ...FLOW, flow: 'write.flow.json', 'allow-write': 'true', 'allow-env': 'Local' });
    assert.equal(allowed.exit, 0, allowed.log);
    assert.equal(w.server.requests.at(-1).method, 'POST');
    w.write('junk.flow.json', '{nope');
    const config = await act(w, { ...FLOW, flow: 'junk.flow.json' });
    assert.equal(config.exit, 3);
    assert.match(config.log, /not valid JSON/);
  } finally { await w.close(); }
});

test('drift: a removed operation fails the job with exit 2, fail-on none passes, and the drift JUnit report is written', async () => {
  const w = await workspace();
  try {
    const next = JSON.parse(JSON.stringify(w.snapshot));
    next.operations = next.operations.filter((o) => o.httpMethod !== 'DELETE');
    w.write('next.json', next);
    const r = await act(w, { baseline: 'snap.json', catalog: 'next.json' });
    assert.equal(r.exit, 2, r.log);
    assert.equal(r.outputs.drift, 'true');
    assert.equal(r.outputs['drift-failed'], 'true');
    assert.match(r.jobSummary, /## Reqzen: Drift found/);
    assert.match(r.jobSummary, /Removed \(1\):\n- `DELETE \/shop\/v1\/items\/\{itemId\}` \(breaking\)/);
    assert.match(r.read(path.join(r.dir, 'reqzen-report', 'drift.junit.xml')), /Removed \(breaking\)/);
    assert.equal((await act(w, { baseline: 'snap.json', catalog: 'next.json', 'fail-on': 'none' })).exit, 0);
    assert.equal((await act(w, { baseline: 'snap.json', catalog: 'snap.json' })).exit, 0);
  } finally { await w.close(); }
});

test('scan-path: scans the project, uses it as the catalog and as the current side of the drift check', async () => {
  const w = await workspace();
  try {
    fs.cpSync(path.join(__dirname, '..', 'fixtures', 'scan-sample', 'shop-service'), path.join(w.dir, 'svc'), { recursive: true });
    const r = await act(w, { 'scan-path': 'svc', service: 'shop', baseline: 'snap.json', flow: 'read.flow.json', environment: 'Local', 'env-file': 'envs.json', rules: 'spring' });
    assert.equal(r.exit, 0, r.log + r.jobSummary);
    assert.match(r.jobSummary, /Scanned 4 operations in 1 service/);
    assert.match(r.jobSummary, /No drift\./);
    assert.ok(fs.existsSync(path.join(w.dir, 'reqzen-report', 'current.json')));
  } finally { await w.close(); }
});

test('pull request comment: created once, then updated in place; the body is the summary and carries the marker', async () => {
  const w = await workspace();
  try {
    const gh = fakeGithub([{ body: 'someone else' }]);
    const env = { GITHUB_TOKEN: TOKEN };
    const first = await act(w, FLOW, { env, fetch: gh.fetch, event: PR });
    assert.equal(first.commented, 'created');
    assert.equal(gh.comments.length, 2);
    assert.ok(gh.comments[1].body.startsWith(lib.MARKER));
    assert.match(gh.comments[1].body, /Reqzen: Passed/);
    const second = await act(w, { ...FLOW, flow: 'write.flow.json' }, { env, fetch: gh.fetch, event: PR });
    assert.equal(second.commented, 'updated');
    assert.equal(gh.comments.length, 2, 'the same comment is edited');
    assert.match(gh.comments[1].body, /Blocked by policy/);
    assert.equal(gh.calls[0].headers.authorization, `Bearer ${TOKEN}`);
    assert.match(gh.calls[0].url, /^https:\/\/api\.example\.test\/repos\/acme\/shop\/issues\/7\/comments/);
    assert.equal(first.outputs.commented, 'created');
  } finally { await w.close(); }
});

test('the comment is skipped when turned off, outside a pull request, or without a token; a write failure is a warning, not a failed job', async () => {
  const w = await workspace();
  try {
    const gh = fakeGithub();
    const env = { GITHUB_TOKEN: TOKEN };
    assert.equal((await act(w, { ...FLOW, comment: 'false' }, { env, fetch: gh.fetch, event: PR })).commented, 'no');
    assert.equal((await act(w, FLOW, { env, fetch: gh.fetch })).commented, 'no');
    assert.equal((await act(w, FLOW, { fetch: gh.fetch, event: PR })).commented, 'no');
    assert.equal(gh.calls.length, 0);
    const denied = await act(w, FLOW, { env, event: PR, fetch: async () => ({ ok: false, status: 403, json: async () => ({}) }) });
    assert.equal(denied.exit, 0, 'a read-only token (a fork) does not fail the job');
    assert.equal(denied.commented, 'failed');
    assert.match(denied.log, /::warning::The pull request comment was not written/);
    const boom = await act(w, FLOW, { env, event: PR, fetch: async () => { throw new Error(`network down ${TOKEN}`); } });
    assert.equal(boom.exit, 0);
    assert.doesNotMatch(boom.log.split('\n').filter((l) => !l.startsWith('::add-mask::')).join('\n'), new RegExp(TOKEN));
  } finally { await w.close(); }
});

test('comment lookup pages through more than 100 comments to find the Reqzen one', async () => {
  const w = await workspace();
  try {
    const many = Array.from({ length: 120 }, (_, i) => ({ body: `c${i}` }));
    many.push({ body: `${lib.MARKER}\nold report` });
    const gh = fakeGithub(many);
    const r = await act(w, FLOW, { env: { GITHUB_TOKEN: TOKEN }, fetch: gh.fetch, event: PR });
    assert.equal(r.commented, 'updated');
    assert.equal(gh.comments.length, 121);
  } finally { await w.close(); }
});

test('secrets: masked in the runner log first, and removed from the log, the summary and the comment even if the CLI prints them', async () => {
  const w = await workspace();
  try {
    const evil = async () => ({ code: 1, stdout: '', stderr: `Authorization: Bearer ${TOKEN}\ntoken=${TOKEN}\nplain ${TOKEN}` });
    const gh = fakeGithub();
    const r = await act(w, FLOW, { env: { REQZEN_TOKEN: TOKEN, GITHUB_TOKEN: OTHER_GITHUB_TOKEN }, fetch: gh.fetch, event: PR, runCli: evil });
    assert.match(r.log, new RegExp(`::add-mask::${TOKEN}`));
    assert.match(r.log, new RegExp(`::add-mask::${OTHER_GITHUB_TOKEN}`));
    const logWithoutMasks = r.log.split('\n').filter((l) => !l.startsWith('::add-mask::')).join('\n');
    assert.doesNotMatch(logWithoutMasks, new RegExp(TOKEN));
    assert.doesNotMatch(r.jobSummary, new RegExp(TOKEN));
    assert.doesNotMatch(JSON.stringify(gh.comments), new RegExp(TOKEN));
    assert.equal(r.exit, 1);
  } finally { await w.close(); }
});

test('the CLI is started with a clean environment: no GitHub token and no INPUT_ variables, but the Reqzen token it needs', async () => {
  const w = await workspace();
  try {
    let seen = null;
    await act(w, FLOW, { env: { REQZEN_TOKEN: TOKEN, GITHUB_TOKEN: OTHER_GITHUB_TOKEN }, runCli: async (args, opts) => { seen = { args, env: opts.env }; return { code: 0, stdout: '{}', stderr: '' }; } });
    assert.ok(seen);
    assert.equal(seen.env.GITHUB_TOKEN, undefined);
    assert.equal(Object.keys(seen.env).some((k) => k.startsWith('INPUT_')), false);
    assert.equal(seen.env.REQZEN_TOKEN, TOKEN);
    assert.equal(seen.args[0], 'run');
    assert.ok(seen.args.every((a) => typeof a === 'string'), 'arguments are an array, never a shell string');
  } finally { await w.close(); }
});

test('real token end to end: the flow sends it as a bearer token and it never reaches any report file', async () => {
  const w = await workspace();
  try {
    const r = await act(w, FLOW, { env: { REQZEN_TOKEN: TOKEN } });
    assert.equal(r.exit, 0, r.log);
    assert.equal(w.server.requests.at(-1).headers.authorization, `Bearer ${TOKEN}`);
    for (const f of fs.readdirSync(path.join(r.dir, 'reqzen-report'))) assert.doesNotMatch(fs.readFileSync(path.join(r.dir, 'reqzen-report', f), 'utf8'), new RegExp(TOKEN), f);
    assert.doesNotMatch(r.log.split('\n').filter((l) => !l.startsWith('::add-mask::')).join('\n') + r.jobSummary, new RegExp(TOKEN));
  } finally { await w.close(); }
});
