// Sample projects in every language and framework the tool reads (test/sample-projects/*). For each one: the tool lists
// it, scans it, and runs every operation of it against a small mock server, and the server must receive exactly what the
// contract.json says. This runs the real main process (the same code and the same payload checks as the app), so it
// needs no window and is fast; the window itself is covered by e2e/sample-projects.spec.ts.
//
// A behaviour that is wrong today is written as the correct expectation and marked "todo" with the reason (see
// test/sample-projects/known-issues.json): the run stays green, the gap stays visible, and the test starts passing the
// day the gap is closed.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadMain } = require('./helpers/loadMain');
const projectFinder = require('../lib/projectFinder');
const localScan = require('../lib/localScan');
const sp = require('./sample-projects');

const all = sp.projects();
const supported = sp.supported();
const scan = (folder, extra = {}) => localScan.buildFromFolders([{ folder, service: '', label: path.basename(folder), ...extra }], { scanMode: 'automatic' });
const operationsOf = (built) => JSON.parse(built.text).operations;
const profile = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-sample-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const todoFor = (op, aspect) => (op.known && op.known[aspect] ? { todo: sp.knownIssues[op.known[aspect]] } : {});

test('every framework the tool reads has a sample project, and every contract is well formed', () => {
  const frameworks = new Set(all.map((p) => p.framework));
  for (const name of ['Spring Boot', 'NestJS', 'Express', 'FastAPI', 'Flask', 'Django', 'GraphQL']) assert.ok(frameworks.has(name), `no sample project for ${name}`);
  assert.deepEqual(new Set(supported.filter((p) => p.kind === 'graphql').map((p) => p.graphqlStack)), new Set([
    'GraphQL (GraphQL · Netflix DGS)', 'GraphQL (GraphQL · Spring for GraphQL)', 'GraphQL (GraphQL · NestJS)', 'GraphQL (GraphQL · Kotlin (best effort))', 'GraphQL (GraphQL · schema files only)',
  ]));
  for (const p of all) {
    assert.ok(p.operations.length > 0, p.id);
    assert.equal(new Set(p.operations.map(sp.operationKey)).size, p.operations.length, `${p.id} lists an operation twice`);
    assert.ok(fs.existsSync(p.folder));
  }
});

for (const project of supported) {
  test(`${project.id}: the project list shows it with its language, framework and number of APIs`, () => {
    const found = projectFinder.findProjects(project.folder, null, { scanMode: 'automatic' });
    assert.equal(found.projects.length, 1, JSON.stringify(found));
    const [listed] = found.projects;
    assert.equal(listed.name, project.serviceName);
    assert.equal(listed.operations, project.operations.length);
    assert.ok(listed.frameworks.includes(project.framework), `${listed.frameworks} should include ${project.framework}`);
    if (project.language) assert.ok(listed.languages.includes(project.language), `${listed.languages} should include ${project.language}`);
    assert.deepEqual(listed.stacks.map((s) => s.id), [project.kind === 'graphql' ? 'graphql' : 'rest']);
    assert.equal(listed.stacks[0].operations, project.operations.length);
  });

  test(`${project.id}: a scan finds exactly the operations of the contract`, () => {
    const built = scan(project.folder);
    const operations = operationsOf(built);
    assert.deepEqual(operations.map(sp.scannedKey).sort(), project.operations.map(sp.operationKey).sort());
    assert.ok(operations.every((o) => o.serviceName === project.serviceName), `service name should be ${project.serviceName}`);
    assert.deepEqual(built.report.problems, []);
    assert.equal(built.report.scanMode, 'automatic');
  });

  if (project.kind === 'rest') {
    for (const expected of project.operations) {
      const key = sp.operationKey(expected);
      test(`${project.id}: ${key} has the parameters the contract lists`, todoFor(expected, 'params'), () => {
        const o = operationsOf(scan(project.folder)).find((x) => sp.scannedKey(x) === key);
        const got = (o.definition.operation.parameters || []).map((p) => `${p.in}:${p.name}`).sort();
        assert.deepEqual(got, [...expected.scanParams].sort());
      });
      if (expected.body) {
        test(`${project.id}: ${key} offers a request body`, todoFor(expected, 'body'), () => {
          const o = operationsOf(scan(project.folder)).find((x) => sp.scannedKey(x) === key);
          assert.equal(Boolean(o.definition.operation.requestBody), expected.scanBody === true);
        });
      }
    }
  } else {
    test(`${project.id}: GraphQL operations carry their arguments, permissions, address and rules`, () => {
      const built = scan(project.folder);
      const operations = operationsOf(built);
      for (const expected of project.operations) {
        const o = operations.find((x) => sp.scannedKey(x) === sp.operationKey(expected));
        assert.deepEqual(o.graphql.arguments.map((a) => a.name), expected.arguments, expected.field);
        assert.deepEqual(o.graphql.permissions, expected.permissions || [], `${expected.field} permissions`);
        assert.equal(o.pathTemplate, project.graphqlPath, `${expected.field} address`);
        assert.equal(o.httpMethod, 'POST');
      }
      const label = `GraphQL (${built.report.sources[0].graphqlRules.detected.name})`;
      assert.equal(label, project.graphqlStack);
    });
  }
}

for (const project of all.filter((p) => p.supported === false)) {
  test(`${project.id}: a known gap, the tool reports no endpoints and says so instead of failing`, () => {
    const found = projectFinder.findProjects(project.folder, null, { scanMode: 'automatic' });
    assert.equal(found.projects.length, 0);
    assert.ok(found.notes.length + (found.reasons || []).length > 0, 'the list explains the empty result');
    assert.deepEqual(operationsOf(scan(project.folder)), []);
  });
  test(`${project.id}: finds the endpoints of urls.py`, { todo: project.unsupportedReason }, () => {
    const found = projectFinder.findProjects(project.folder, null, { scanMode: 'automatic' });
    assert.equal(found.projects[0].operations, project.operations.length);
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Execution through the tool: scan with the real IPC handlers, call each operation with request:run, check the server.

async function boot(t, project) {
  const userData = profile(t);
  const app = await loadMain({ userData });
  const mock = await sp.mockServer.start(project);
  t.after(() => mock.close());
  const scanned = await app.call('github:scan', { mode: 'folder', sources: [{ repo: project.folder, service: '', exclude: [] }], generateDocs: false, refresh: true });
  assert.equal(scanned.ok, true, JSON.stringify(scanned));
  const operations = JSON.parse(scanned.text).operations;
  assert.equal((await app.call('env:save', { name: 'Mock', baseUrl: mock.url })).ok, true);
  const environment = (await app.call('env:list')).yours[0];
  const base = { environmentId: environment.id, environmentName: environment.name, token: 'fake-token-value', confirmInsecure: true };
  const find = (expected) => operations.find((o) => sp.scannedKey(o) === sp.operationKey(expected));
  const run = (expected, over = {}) => {
    const operation = find(expected);
    const common = { ...base, operation, acceptIncomplete: true, ...over };
    if (project.kind === 'graphql') {
      return app.call('request:run', { method: 'POST', url: `${mock.url}${project.graphqlPath}`, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: sp.graphqlQuery(expected), variables: {} }), ...common });
    }
    return app.call('request:run', {
      method: expected.method,
      url: sp.restUrl(mock.url, expected),
      headers: { ...(expected.body ? { 'content-type': 'application/json' } : {}), ...(expected.headers || {}) },
      body: expected.body ? JSON.stringify(expected.body) : null,
      ...common,
    });
  };
  return { app, mock, operations, environment, base, find, run };
}

for (const project of supported) {
  const runnable = project.operations.filter((op) => op.run !== false);

  test(`${project.id}: every operation runs through the tool and the server receives exactly that request`, async (t) => {
    const { mock, run } = await boot(t, project);
    for (const expected of runnable) {
      const before = mock.requests.length;
      const result = await run(expected);
      const key = sp.operationKey(expected);
      assert.equal(result.ok, true, `${key}: ${JSON.stringify(result.problems || result)}`);
      assert.equal(result.status, (expected.expect && expected.expect.status) || 200, key);
      assert.equal(mock.requests.length, before + 1, `${key}: exactly one request`);
      const got = mock.requests.at(-1);
      assert.equal(got.headers.authorization, 'Bearer fake-token-value', `${key}: the access token is sent as a bearer token`);
      const body = JSON.parse(result.body);
      if (project.kind === 'graphql') {
        assert.equal(got.method, 'POST');
        assert.equal(got.path, project.graphqlPath);
        assert.equal(got.graphql.field, expected.field, key);
        assert.match(got.graphql.query, new RegExp(`^${expected.type} \\{ ${expected.field}`));
        for (const [name, value] of Object.entries(expected.variables || {})) assert.ok(got.graphql.query.includes(`${name}: `) && got.graphql.query.includes(typeof value === 'object' ? String(Object.values(value)[0]) : String(value)), `${key}: argument ${name} is in the query`);
        assert.equal(body.data[expected.field].marker, `answer-from-${expected.field}`, 'the response shown is the one of this field');
      } else {
        assert.equal(got.route, key, `${key}: the server matched this route`);
        assert.equal(got.method, expected.method);
        assert.deepEqual(got.params, expected.pathParams || {}, `${key}: path parameters`);
        assert.deepEqual(got.query, expected.query || {}, `${key}: query parameters`);
        if (expected.body) assert.deepEqual(JSON.parse(got.body), expected.body, `${key}: body`);
        else assert.equal(got.body, '', `${key}: no body`);
        for (const [name, value] of Object.entries(expected.headers || {})) assert.equal(got.headers[name.toLowerCase()], value, `${key}: header ${name}`);
        if (expected.expect && expected.expect.status === 204) assert.equal(result.body, '');
        else assert.equal(body.marker, `answer-from-${key.replace(' ', '-')}`, 'the response shown is the one of this operation');
      }
    }
    assert.equal(mock.requests.length, runnable.length);
  });

  test(`${project.id}: History and Recent APIs list each operation on its own, with only its own response`, async (t) => {
    const { app, run, operations } = await boot(t, project);
    for (const expected of runnable) await run(expected);
    const recent = (await app.call('history:recent', { limit: 50 })).entries;
    assert.equal(recent.length, runnable.length, 'one Recent row per operation (GraphQL operations share one address)');
    assert.equal(new Set(recent.map((r) => r.apiId)).size, runnable.length, 'each row has its own API id');
    assert.ok(recent.every((r) => r.status === (r.operation.method === 'POST' && project.kind === 'rest' ? 201 : r.status)));
    const history = (await app.call('history:list', { limit: 100 })).entries;
    assert.equal(history.length, runnable.length);
    assert.deepEqual(new Set(history.map((h) => h.apiId)), new Set(recent.map((r) => r.apiId)));
    assert.ok(operations.length >= runnable.length);
    // Running one again moves it to the top and adds no new row.
    const again = runnable[0];
    await run(again);
    const after = (await app.call('history:recent', { limit: 50 })).entries;
    assert.equal(after.length, runnable.length);
    assert.equal(after[0].operationId, (await app.call('history:list', { limit: 1 })).entries[0].operationId);
  });

  test(`${project.id}: the safety checks hold: no token, a wrong address and plain HTTP without confirmation are all refused before anything is sent`, async (t) => {
    const { mock, run } = await boot(t, project);
    const expected = runnable[0];
    const refused = async (over, pattern) => {
      const before = mock.requests.length;
      const r = await run(expected, over);
      assert.equal(r.ok, false);
      assert.match((r.problems || []).join(' '), pattern);
      assert.equal(mock.requests.length, before, 'nothing reached the server');
    };
    await refused({ token: '' }, /access token/i);
    await refused({ confirmInsecure: false }, /http/i);
    await refused({ url: 'http://127.0.0.1:1/elsewhere' }, /./);
  });

  const incomplete = (scanned) => scanned.filter((o) => o.schemaComplete === false);
  test(`${project.id}: an API whose contract is incomplete is blocked until it is approved, and then runs`, async (t) => {
    const { mock, run, operations } = await boot(t, project);
    const blocked = incomplete(operations);
    for (const o of blocked) {
      const expected = runnable.find((op) => sp.operationKey(op) === sp.scannedKey(o));
      if (!expected) continue;
      const before = mock.requests.length;
      const refused = await run(expected, { acceptIncomplete: false });
      assert.equal(refused.ok, false, sp.operationKey(expected));
      assert.match(refused.problems.join(' '), /contract is incomplete/);
      assert.equal(mock.requests.length, before);
      assert.equal((await run(expected, { acceptIncomplete: true })).ok, true);
    }
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The whole parent folder at once.

test('a parent folder with every sample project lists each one with the right stacks and scans them all in one scan', async (t) => {
  const parent = sp.makeParent();
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const app = await loadMain({ userData: profile(t) });
  const found = await app.call('projects:findLocal', { folder: parent });
  assert.equal(found.ok, true);
  const names = found.projects.map((p) => p.name).sort();
  assert.deepEqual(names, supported.map((p) => p.serviceName).sort(), 'every supported project is listed, the Django one is not');
  for (const project of supported) {
    const listed = found.projects.find((p) => p.name === project.serviceName);
    assert.equal(listed.operations, project.operations.length, project.id);
    assert.deepEqual(listed.stacks.map((s) => s.id), [project.kind === 'graphql' ? 'graphql' : 'rest'], project.id);
  }
  const sources = found.projects.map((p) => ({ repo: p.absolute, service: p.name, exclude: [] }));
  const scanned = await app.call('github:scan', { mode: 'folder', sources, splitProjects: false, generateDocs: false, refresh: true });
  assert.equal(scanned.ok, true, JSON.stringify(scanned.problems));
  const operations = JSON.parse(scanned.text).operations;
  assert.equal(operations.length, supported.reduce((sum, p) => sum + p.operations.length, 0));
  for (const project of supported) {
    const mine = operations.filter((o) => o.serviceName === project.serviceName);
    assert.deepEqual(mine.map(sp.scannedKey).sort(), project.operations.map(sp.operationKey).sort(), project.id);
  }
  assert.equal(scanned.report.scanMode, 'automatic');
  // Several services share one catalogue and one Sources entry, which can be renamed.
  const listed = await app.call('snapshot:list');
  assert.equal(listed.snapshots.length, 1);
  assert.equal((await app.call('snapshot:rename', { id: listed.snapshots[0].id, name: 'All sample projects' })).ok, true);
});

test('leaving the REST or the GraphQL part of a project out of a scan works for every language', async (t) => {
  const app = await loadMain({ userData: profile(t) });
  for (const project of supported) {
    const only = (exclude) => app.call('github:scan', { mode: 'folder', sources: [{ repo: project.folder, service: '', exclude }], generateDocs: false, refresh: true }).then((r) => JSON.parse(r.text).operations.length);
    const own = project.kind === 'graphql' ? 'graphql' : 'rest';
    assert.equal(await only([]), project.operations.length, `${project.id} with everything`);
    assert.equal(await only([own]), 0, `${project.id} with its own part left out`);
  }
});

test('"Only the rules I choose" still scans a REST project with its chosen rules, and a GraphQL project needs GraphQL rules', async (t) => {
  const userData = profile(t);
  require('../lib/preferences').save(path.join(userData, 'preferences.json'), { scanMode: 'chosen' });
  const app = await loadMain({ userData });
  const spring = supported.find((p) => p.id === 'spring-java');
  const dgs = supported.find((p) => p.id === 'graphql-dgs');
  const count = (project) => app.call('github:scan', { mode: 'folder', sources: [{ repo: project.folder, service: '', exclude: [] }], generateDocs: false, refresh: true }).then((r) => JSON.parse(r.text).operations.length);
  assert.equal(await count(spring), spring.operations.length);
  // The default GraphQL rules are the Netflix DGS ones, so that project is found; the REST rules never read a schema.
  assert.equal(await count(dgs), dgs.operations.length);
});
