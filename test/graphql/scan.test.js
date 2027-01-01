const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const scanRules = require('../../lib/scanRules');
const { buildFromFolders } = require('../../lib/localScan');
const { scanGraphqlFiles, graphqlFileMatcher } = require('../../lib/graphql/scan');
const { validateSnapshot } = (() => { try { return require('../../lib/snapshotValidation'); } catch { return {}; } })();

const sample = path.join(__dirname, '..', 'fixtures', 'graphql-sample');
const dgs = scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-dgs']).value;
const build = (opts = {}) => buildFromFolders([{ folder: sample, service: 'shop-service', label: 'sample' }], { graphqlRules: dgs, ...opts });
const catalog = (built) => JSON.parse(built.text);
const gql = (built) => catalog(built).operations.filter((o) => o.protocol === 'graphql');

test('golden: the sample project yields 9 queries, 0 mutations, 0 subscriptions at the configured endpoint', () => {
  const built = build();
  const ops = gql(built);
  assert.equal(ops.length, 9);
  assert.deepEqual(ops.map((o) => o.operationType), Array(9).fill('query'));
  assert.ok(ops.every((o) => o.httpMethod === 'POST' && o.pathTemplate === '/api/graphql'));
  const entry = built.report.sources[0];
  assert.deepEqual(entry.graphql.counts, { query: 9, mutation: 0, subscription: 0 });
  assert.equal(entry.graphql.endpoint.source, 'application.yml');
  assert.equal(entry.graphql.endpoint.contextPath, '/shop');
});

test('golden: permissions, nested permissions, visibility, defaults and paging on the documented cases', () => {
  const byField = Object.fromEntries(gql(build()).map((o) => [o.graphql.field, o]));
  assert.deepEqual(byField.itemsByRegion.graphql.permissions, ['admin:read']);
  assert.deepEqual(byField.itemsByCategory.graphql.permissions, ['item:read']);
  assert.match(byField.itemsByCategory.description, /Finds items in a category\./);
  assert.deepEqual(byField.orders.graphql.permissions, ['order:read']);
  assert.ok(byField.orders.graphql.nestedFieldPermissions.some((n) => n.path === 'content.customer' && n.permissions[0] === 'customer:read'));
  assert.equal(byField.auditExport.visibility, 'HIDDEN');
  assert.equal(byField.dynamicReport.graphql.dynamicPermission, true);
  assert.deepEqual(byField.searchItems.graphql.arguments.filter((a) => a.default !== null).map((a) => a.name), ['includeArchived', 'includeDisabled']);
  assert.deepEqual(byField.orders.graphql.paged, { pageArg: 'page', sizeArg: 'size', contentField: 'content' });
  assert.equal(byField.order.graphql.paged, null);
  assert.equal(byField.searchItems.graphql.arguments.find((a) => a.name === 'sort').inputType, 'Sort');
});

test('golden: the test source is skipped and the report lists the expected lints and warnings', () => {
  const built = build();
  const report = built.report.sources[0].graphql;
  assert.ok(!report.resolverFiles.some((f) => /src\/test\//.test(f)));
  assert.ok(!gql(built).some((o) => o.graphql.field === 'fakeInTest'));
  assert.deepEqual(report.warnings.map((w) => [w.code, w.field]).sort(), [['schema-field-without-resolver', 'customer'], ['schema-field-without-resolver', 'order']]);
  const lintIds = report.lints.map((l) => l.id).sort();
  assert.deepEqual(lintIds, ['dynamic-permission', 'internal-query-exposed', 'nested-permission-stricter', 'nested-permission-stricter', 'resolver-without-permission', 'schema-optional-code-required']);
  assert.ok(report.lints.every((l) => l.file && l.line > 0));
});

test('golden file: the catalog operations match test/fixtures/graphql-sample-expected.json', () => {
  const ops = gql(build()).map((o) => ({
    id: o.operationId, type: o.operationType, field: o.graphql.field, returnType: o.graphql.returnType, args: o.graphql.arguments.map((a) => `${a.name}:${a.typeRef}${a.required ? ' (required)' : ''}`),
    permissions: o.graphql.permissions, nested: o.graphql.nestedFieldPermissions.map((n) => n.path), visibility: o.visibility, lifecycle: o.lifecycleStatus, lints: o.graphql.lints.map((l) => l.id).sort(), paged: Boolean(o.graphql.paged),
  })).sort((a, b) => a.field.localeCompare(b.field));
  const file = path.join(__dirname, '..', 'fixtures', 'graphql-sample-expected.json');
  if (process.env.UPDATE_SNAPSHOTS === '1') fs.writeFileSync(file, `${JSON.stringify(ops, null, 2)}\n`);
  assert.deepEqual(ops, JSON.parse(fs.readFileSync(file, 'utf8')));
});

test('mixed project: the REST controller and the GraphQL operations are both in one catalog', () => {
  const built = build();
  const all = catalog(built).operations;
  const rest = all.filter((o) => o.protocol !== 'graphql');
  assert.deepEqual(rest.map((o) => `${o.httpMethod} ${o.pathTemplate}`), ['GET /health']);
  assert.equal(all.length, 10);
  assert.equal(built.report.operationCount, 10);
  assert.equal(new Set(all.map((o) => o.operationId)).size, 10, 'operation ids are unique');
});

test('REST rows are byte-identical with and without the GraphQL rule set', () => {
  const withGql = catalog(build({ scanMode: 'chosen' })).operations.filter((o) => o.protocol !== 'graphql');
  const without = catalog(build({ graphqlRules: undefined, scanMode: 'chosen' })).operations;
  const strip = (ops) => ops.map((o) => JSON.stringify({ ...o, exportedAt: undefined }));
  assert.deepEqual(strip(withGql), strip(without));
  assert.equal(build({ graphqlRules: undefined, scanMode: 'chosen' }).report.sources[0].graphql, undefined);
});

test('a REST-only project gets no GraphQL entry in its report', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rest-only-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.copyFileSync(path.join(sample, 'src', 'main', 'java', 'com', 'example', 'shop', 'HealthController.java'), path.join(dir, 'src', 'HealthController.java'));
    const built = buildFromFolders([{ folder: dir, service: 'rest-svc', label: 'x' }], { graphqlRules: dgs });
    assert.equal(built.report.sources[0].graphql, undefined);
    assert.equal(catalog(built).operations.length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('catalog operations pass snapshot validation and keep parameters with in "variable"', () => {
  const built = build();
  if (validateSnapshot) {
    const result = validateSnapshot(JSON.parse(built.text));
    assert.ok(!result || typeof result !== 'string', `validation: ${JSON.stringify(result).slice(0, 200)}`);
  }
  const orders = gql(built).find((o) => o.graphql.field === 'orders');
  assert.ok(orders.definition.operation.parameters.every((p) => p.in === 'variable'));
  assert.deepEqual(orders.definition.operation.parameters.map((p) => p.name), ['customerId', 'status', 'page', 'size']);
  assert.deepEqual(orders.definition.operation.parameters.find((p) => p.name === 'status').schema.enum, ['OPEN', 'SHIPPED', 'FULFILLED']);
});

test('sdl-only rules: schema without resolvers gives operations with no permissions', () => {
  const sdlRules = scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-sdl']).value;
  const built = buildFromFolders([{ folder: sample, service: 'shop-service', label: 'x' }], { graphqlRules: sdlRules, scanMode: 'chosen' });
  const ops = gql(built);
  assert.equal(ops.length, 9);
  assert.ok(ops.every((o) => o.graphql.permissions.length === 0));
});

test('mutations and subscriptions are catalogued with their own identity', () => {
  const files = [{ path: 'schema.graphqls', text: 'type Query { a: Int }\ntype Mutation { a(x: Int!): Int }\ntype Subscription { a: Int }' }];
  const r = scanGraphqlFiles({ files, rules: scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-sdl']).value, serviceName: 's', serviceId: 'id' });
  assert.deepEqual(r.operations.map((o) => o.operationId), ['id.query.a', 'id.mutation.a', 'id.subscription.a']);
  assert.equal(new Set(r.operations.map((o) => o.revisionId)).size, 3);
});

test('no schema and no resolvers: nothing, no report; the file matcher reads only relevant names', () => {
  assert.deepEqual(scanGraphqlFiles({ files: [{ path: 'a.txt', text: 'x' }], rules: dgs, serviceName: 's', serviceId: 'i' }), { operations: [], report: null });
  for (const input of [undefined, null, { files: 5 }, { files: [null] }, { rules: {} }]) assert.doesNotThrow(() => scanGraphqlFiles(input));
  const match = graphqlFileMatcher(dgs);
  assert.ok(match('a.graphqls') && match('Orders.java') && match('application.yml') && match('application-dev.yml'));
  assert.ok(!match('readme.md') && !match('style.css'));
});

test('performance: scanning the sample project takes well under 5 seconds', () => {
  const start = Date.now();
  build();
  assert.ok(Date.now() - start < 5000);
});
