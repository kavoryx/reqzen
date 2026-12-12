const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const scanRules = require('../lib/scanRules');
const graphql = require('../lib/graphql/rules');

const dgs = () => JSON.parse(JSON.stringify(scanRules.GRAPHQL_PRESETS['graphql-dgs']));

test('five GraphQL presets exist and each validates without problems', () => {
  assert.deepEqual(Object.keys(scanRules.GRAPHQL_PRESETS).sort(), ['graphql-dgs', 'graphql-kotlin', 'graphql-nestjs', 'graphql-sdl', 'graphql-spring']);
  for (const [id, preset] of Object.entries(scanRules.GRAPHQL_PRESETS)) {
    const result = scanRules.validate(preset);
    assert.deepEqual(result.problems, [], id);
    assert.equal(result.value.kind, 'graphql', id);
  }
});

test('the DGS preset matches the design document (marker, root types, depth)', () => {
  const { value } = scanRules.validate(dgs());
  assert.equal(value.schema.rootTypes.query, 'Query');
  assert.deepEqual(value.resolvers.classMarkers, ['DgsComponent']);
  assert.deepEqual(value.resolvers.operations.map((o) => o.annotation), ['DgsQuery', 'DgsMutation', 'DgsSubscription']);
  assert.equal(value.selection.defaultDepth, 2);
  assert.equal(value.endpoint.defaultPath, '/graphql');
});

test('the SDL preset has schema files only and is valid', () => {
  const { value, problems } = scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-sdl']);
  assert.deepEqual(problems, []);
  assert.equal(value.resolvers, null);
});

test('"(?i)" at the start of a pattern means ignore case', () => {
  const re = graphql.compilePattern('(?i)(internal|service-to-service)');
  assert.ok(re.test('# INTERNAL use only'));
  assert.ok(!graphql.compilePattern('internal').test('INTERNAL'));
});

test('broken variants produce problems, never exceptions', () => {
  const cases = [
    ['empty query root', (r) => { r.schema.rootTypes.query = ''; }, /query root/i],
    ['no schema extension', (r) => { r.schema.fileExtensions = []; }, /file types/i],
    ['bad extension', (r) => { r.schema.fileExtensions = ['graphqls']; }, /file types/i],
    ['invalid regex', (r) => { r.schema.skipPathPattern = '('; }, /not a valid regular expression/i],
    ['evil regex', (r) => { r.resolvers.skipFilePattern = '(a+)+$'; }, /skip files/i],
    ['bad internal marker regex', (r) => { r.schema.internalMarkers[0].commentPattern = '[unclosed'; }, /internal-marker/i],
    ['bad permission regex', (r) => { r.resolvers.permissions[0].valuePatterns = ['(']; }, /permission value pattern/i],
    ['resolvers without operations', (r) => { r.resolvers.operations = []; }, /no operation markers/i],
    ['bad name transform', (r) => { r.resolvers.fieldConstantResolution.nameTransform = 'upper'; }, /transform/i],
    ['depth 0', (r) => { r.selection.defaultDepth = 0; }, /depth/i],
    ['depth 7', (r) => { r.selection.defaultDepth = 7; }, /depth/i],
    ['101 class markers', (r) => { r.resolvers.classMarkers = Array.from({ length: 101 }, (_, i) => `M${i}`); }, /at most 100/i],
    ['relative endpoint', (r) => { r.endpoint.defaultPath = 'graphql'; }, /start with/i],
    ['no name', (r) => { r.name = ' '; }, /name/i],
  ];
  for (const [label, mutate, expected] of cases) {
    const rules = dgs();
    mutate(rules);
    let result;
    assert.doesNotThrow(() => { result = scanRules.validate(rules); }, label);
    assert.ok(result.problems.length > 0, `${label}: expected a problem`);
    assert.ok(result.problems.some((p) => expected.test(p)), `${label}: got ${JSON.stringify(result.problems)}`);
  }
});

test('garbage input does not throw', () => {
  for (const input of [null, undefined, 5, 'x', [], { kind: 'graphql' }, { kind: 'graphql', schema: 5, resolvers: 'x', endpoint: [], selection: null }]) {
    assert.doesNotThrow(() => scanRules.validate(input));
  }
  assert.ok(scanRules.validate({ kind: 'graphql' }).problems.length > 0);
});

test('every existing HTTP preset still validates and is not given a kind', () => {
  for (const [id, preset] of Object.entries(scanRules.PRESETS)) {
    const result = scanRules.validate(preset);
    // Known from before S21: the Django preset has path() with no fixed method and no method argument.
    const expected = id === 'django' ? ['A marker with no fixed method needs the name of the argument that gives the method.'] : [];
    assert.deepEqual(result.problems, expected, id);
    assert.equal('kind' in result.value, false, id);
  }
  // A saved set without "kind" is an HTTP set.
  assert.deepEqual(scanRules.validate(scanRules.SPRING).problems, []);
});

test('a saved GraphQL set never changes the REST rules used for scanning', () => {
  const rest = scanRules.activeRules(null);
  assert.deepEqual(scanRules.activeRules(dgs()), rest);
  assert.equal(scanRules.activeGraphqlRules(null).kind, 'graphql');
  assert.equal(scanRules.activeGraphqlRules(scanRules.SPRING).name, scanRules.validate(dgs()).value.name);
});

test('GraphQL rules save to their own file with owner-only mode and reload', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gql-rules-'));
  const file = path.join(dir, 'graphql-rules.json');
  try {
    const saved = scanRules.save(file, dgs());
    assert.deepEqual(saved.problems, []);
    if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(scanRules.activeGraphqlRules(scanRules.load(file)).name, 'Spring Boot GraphQL (Netflix DGS)');
    const bad = dgs(); bad.schema.rootTypes.query = '';
    assert.ok(scanRules.save(file, bad).problems.length > 0);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
