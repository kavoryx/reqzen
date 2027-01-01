// The reported bug: a Spring Boot service that only serves GraphQL (no REST controller) was dropped as "no endpoints",
// so the scan never started. These tests use the same finder and scanner the app uses.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { findProjects } = require('../../lib/projectFinder');
const scanRules = require('../../lib/scanRules');
const { runScan } = require('../../lib/scanRunner');
const { buildFromFolders, chooseGraphqlRules, stripBom } = require('../../lib/localScan');

const fixtures = path.join(__dirname, '..', 'fixtures');
const books = path.join(fixtures, 'graphql-spring-sample');
const gqlOps = (built) => JSON.parse(built.text).operations.filter((o) => o.protocol === 'graphql');

test('a GraphQL-only Spring Boot project is found, with its stack and operation count', () => {
  const { projects, notes } = findProjects(books, null);
  assert.equal(projects.length, 1, JSON.stringify(notes));
  const [p] = projects;
  assert.equal(p.name, 'books-service');
  assert.equal(p.operations, 3);
  assert.equal(p.graphql.presetId, 'graphql-spring');
  assert.equal(p.graphql.confidence, 'high');
  assert.ok(p.frameworks.includes('GraphQL'));
  assert.match(p.manifest, /GraphQL/);
  assert.deepEqual(notes, []);
});

test('REST projects are listed exactly as before, and a mixed project counts both', () => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-pf-'));
  try {
    fs.cpSync(path.join(fixtures, 'graphql-sample'), path.join(parent, 'shop'), { recursive: true });
    fs.cpSync(books, path.join(parent, 'books'), { recursive: true });
    fs.mkdirSync(path.join(parent, 'docs'));
    fs.writeFileSync(path.join(parent, 'docs', 'readme.md'), '# nothing');
    const { projects, notes } = findProjects(parent, null);
    assert.deepEqual(projects.map((p) => p.name).sort(), ['books-service', 'shop-service']);
    const shop = projects.find((p) => p.name === 'shop-service');
    assert.ok(shop.operations > shop.graphql.operations, 'REST controller operations are counted as well');
    assert.deepEqual(notes, []);
  } finally { fs.rmSync(parent, { recursive: true, force: true }); }
});

test('the test folder is never read as a project, and a folder with no GraphQL and no REST is still left out', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-pf-'));
  try {
    fs.mkdirSync(path.join(dir, 'empty', 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'empty', 'src', 'A.java'), 'class A {}');
    const found = findProjects(dir, null);
    assert.deepEqual(found.projects, []);
    assert.match(found.notes[0], /no endpoints/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('scanning with no GraphQL rules chosen picks the rules that fit, and finds the permissions the DGS rules cannot', async () => {
  const dgs = scanRules.activeGraphqlRules(null);
  const auto = await runScan({ sources: [{ folder: books, service: 'books-service', label: 'books' }], rules: scanRules.activeRules(null), graphqlRules: dgs, graphqlAuto: true });
  const byField = Object.fromEntries(gqlOps(auto).map((o) => [o.graphql.field, o]));
  assert.deepEqual(Object.keys(byField).sort(), ['addBook', 'book', 'books']);
  assert.deepEqual(byField.book.graphql.permissions, ['book:read']);
  assert.deepEqual(byField.addBook.graphql.permissions, ['book:write']);
  assert.equal(byField.book.pathTemplate, '/api/graphql');
  assert.ok(!('fakeInTest' in byField), 'test sources are skipped');
  assert.equal(auto.report.rulesUsed.graphql, 'Spring for GraphQL');
  assert.equal(auto.report.sources[0].graphqlRules.source, 'auto-detected');
  assert.deepEqual(auto.report.ruleSuggestions.map((s) => [s.presetId, s.applied]), [['graphql-spring', true]]);
});

test('rules the user chose are kept, and the better fit is only suggested', async () => {
  const dgs = scanRules.activeGraphqlRules(null);
  const saved = await runScan({ sources: [{ folder: books, service: 'books-service', label: 'books' }], rules: scanRules.activeRules(null), graphqlRules: dgs, graphqlAuto: false, scanMode: 'chosen' });
  assert.equal(saved.report.rulesUsed.graphql, dgs.name);
  assert.equal(saved.report.sources[0].graphqlRules.source, 'saved');
  assert.deepEqual(saved.report.ruleSuggestions.map((s) => [s.presetId, s.applied, s.current]), [['graphql-spring', false, dgs.name]]);
  assert.equal(gqlOps(saved).length, 3, 'the schema is the contract, so the operations are found with any GraphQL rules');
  assert.deepEqual(gqlOps(saved).find((o) => o.graphql.field === 'book').graphql.permissions, [], 'only the matching rules read the resolver annotations');
});

test('chosen rules that already fit raise no suggestion, and custom rules are never second-guessed', () => {
  const springRules = scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-spring']).value;
  const files = [{ path: 'A.java', text: 'import org.springframework.graphql.x; @QueryMapping' }];
  assert.equal(chooseGraphqlRules(springRules, files, false).info.suggestion, null);
  const custom = { ...springRules, resolvers: { ...springRules.resolvers, operations: [{ annotation: 'Mine', type: 'query', fieldArgument: 'field', fieldFallback: 'methodName' }] } };
  assert.equal(chooseGraphqlRules(custom, files, false).info.suggestion, null);
  assert.equal(chooseGraphqlRules(custom, files, true).rules, custom, 'auto mode does not replace a custom set either');
});

test('NestJS and schema-only projects are fitted too', async () => {
  const nest = await runScan({ sources: [{ folder: path.join(fixtures, 'graphql-nest-sample'), service: 'tasks', label: 't' }], rules: scanRules.activeRules(null), graphqlRules: scanRules.activeGraphqlRules(null), graphqlAuto: true });
  assert.equal(nest.report.rulesUsed.graphql, scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-nestjs']).value.name);
  assert.equal(gqlOps(nest).length, 1);
  const found = findProjects(path.join(fixtures, 'graphql-nest-sample'), null);
  assert.equal(found.projects[0].graphql.presetId, 'graphql-nestjs');
});

test('Windows files (byte order mark, CRLF) scan the same as Unix files', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-win-'));
  try {
    const copy = path.join(dir, 'books');
    fs.cpSync(books, copy, { recursive: true });
    const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
    for (const file of walk(copy)) {
      const text = fs.readFileSync(file, 'utf8').replace(/\r?\n/g, '\r\n');
      fs.writeFileSync(file, `﻿${text}`);
    }
    const rules = scanRules.activeGraphqlRules(null);
    const unix = buildFromFolders([{ folder: books, service: 'b', label: 'b' }], { graphqlRules: rules, graphqlAuto: true });
    const win = buildFromFolders([{ folder: copy, service: 'b', label: 'b' }], { graphqlRules: rules, graphqlAuto: true });
    const shape = (b) => gqlOps(b).map((o) => `${o.graphql.field}|${o.graphql.permissions}|${o.pathTemplate}|${o.graphql.arguments.map((a) => a.name).join(',')}`).sort();
    assert.deepEqual(shape(win), shape(unix));
    assert.equal(shape(win).length, 3);
    assert.equal(findProjects(copy, null).projects[0].graphql.presetId, 'graphql-spring');
    assert.equal(stripBom('﻿abc'), 'abc');
    assert.equal(stripBom('abc'), 'abc');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
