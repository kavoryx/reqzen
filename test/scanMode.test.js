// Automatic scan mode: one scan applies every rule that fits each project, so a folder with REST controllers and a
// GraphQL schema is read completely; "chosen" keeps the old behaviour of using only the rules chosen in Settings.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const scanMode = require('../lib/scanMode');
const localScan = require('../lib/localScan');
const projectFinder = require('../lib/projectFinder');
const scanRules = require('../lib/scanRules');

const fixtures = path.join(__dirname, 'fixtures');
const mixed = path.join(fixtures, 'mixed-spring-sample');
const restOnly = path.join(fixtures, 'spring-placeholder-sample');
const build = (folder, extra = {}, source = {}) => localScan.buildFromFolders([{ folder, service: 'svc', label: 'x', ...source }], extra);
const kinds = (built) => {
  const ops = JSON.parse(built.text).operations;
  return { rest: ops.filter((o) => !o.graphql).length, graphql: ops.filter((o) => o.graphql).length };
};

test('anything but "chosen" means automatic, and exclusions keep only the two known stacks', () => {
  assert.equal(scanMode.normalize(undefined), 'automatic');
  assert.equal(scanMode.normalize('nonsense'), 'automatic');
  assert.equal(scanMode.normalize('chosen'), 'chosen');
  assert.deepEqual(scanMode.cleanExclude(['rest', 'graphql', 'rest', 'soap', 7]), ['rest', 'graphql']);
  assert.deepEqual(scanMode.cleanExclude('rest'), []);
});

test('automatic reads REST and GraphQL of one project in a single scan', () => {
  const built = build(mixed);
  assert.deepEqual(kinds(built), { rest: 2, graphql: 3 });
  assert.equal(built.report.scanMode, 'automatic');
  assert.match(built.report.rulesUsed.http, /^Automatic/);
  assert.equal(built.report.rulesUsed.graphql, 'Spring for GraphQL');
});

test('"only the rules I choose" keeps the old behaviour: the chosen REST rules, no GraphQL unless GraphQL rules are given', () => {
  const built = build(mixed, { scanMode: 'chosen' });
  assert.deepEqual(kinds(built), { rest: 2, graphql: 0 });
  assert.equal(built.report.scanMode, 'chosen');
  const withGraphql = build(mixed, { scanMode: 'chosen', graphqlRules: scanRules.activeGraphqlRules(null) });
  assert.deepEqual(kinds(withGraphql), { rest: 2, graphql: 3 });
});

test('a project with no GraphQL gets no GraphQL pass, no noise and no problems', () => {
  const built = build(restOnly);
  assert.equal(kinds(built).graphql, 0);
  assert.ok(kinds(built).rest > 0);
  assert.deepEqual(built.report.problems, []);
});

test('a stack left out in the preview is not scanned', () => {
  assert.deepEqual(kinds(build(mixed, {}, { exclude: ['graphql'] })), { rest: 2, graphql: 0 });
  assert.deepEqual(kinds(build(mixed, {}, { exclude: ['rest'] })), { rest: 0, graphql: 3 });
  assert.deepEqual(kinds(build(mixed, {}, { exclude: ['rest', 'graphql'] })), { rest: 0, graphql: 0 });
  assert.deepEqual(build(mixed, {}, { exclude: ['rest'] }).report.sources[0].excluded, ['rest']);
});

test('rules the person wrote are added to the built-in rules, never used instead of them', () => {
  const custom = JSON.parse(JSON.stringify(scanRules.activeRules(null)));
  custom.name = 'My rules';
  custom.id = 'my-rules';
  const automatic = build(mixed, { rules: custom });
  assert.deepEqual(kinds(automatic), { rest: 2, graphql: 3 });
  assert.match(automatic.report.rulesUsed.http, /^Automatic/);
});

test('the project preview lists what each project is made of', () => {
  const found = projectFinder.findProjects(mixed, null, {});
  assert.equal(found.projects.length, 1);
  const [project] = found.projects;
  assert.deepEqual(project.stacks.map((s) => [s.id, s.operations]), [['rest', 2], ['graphql', 3]]);
  assert.equal(project.operations, 5);
  // "Only the rules I choose" scans the whole project with the chosen rules, so no part can be left out.
  assert.deepEqual(projectFinder.findProjects(mixed, null, { scanMode: 'chosen' }).projects[0].stacks, []);
  const rest = projectFinder.findProjects(restOnly, null, {}).projects[0];
  assert.deepEqual(rest.stacks.map((s) => s.id), ['rest']);
});

test('a folder holding a REST service and a GraphQL-only service lists both, each with its own stack', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-mode-'));
  try {
    fs.cpSync(restOnly, path.join(root, 'alerts'), { recursive: true });
    fs.cpSync(path.join(fixtures, 'graphql-spring-sample'), path.join(root, 'books'), { recursive: true });
    const found = projectFinder.findProjects(root, null, {});
    const byName = Object.fromEntries(found.projects.map((p) => [p.name, p.stacks.map((s) => s.id)]));
    assert.deepEqual(byName, { 'alerts-service': ['rest'], 'books-service': ['graphql'] });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Windows-style files (CRLF and a byte-order mark) are scanned the same in automatic mode', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-mode-win-'));
  try {
    fs.cpSync(mixed, root, { recursive: true });
    const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).forEach((e) => {
      const file = path.join(dir, e.name);
      if (e.isDirectory()) return walk(file);
      if (/\.(java|graphqls|yml|xml)$/.test(e.name)) fs.writeFileSync(file, `\uFEFF${fs.readFileSync(file, 'utf8').replace(/\r?\n/g, '\r\n')}`);
      return undefined;
    });
    walk(root);
    assert.deepEqual(kinds(build(root)), { rest: 2, graphql: 3 });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// A parent folder with many projects was cut off after 5,000 matching files in total, so every project the walk
// reached late (a GraphQL service among them) was silently missing from the list.
function bigParent(t, bigFiles) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-big-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.cpSync(path.join(fixtures, 'graphql-spring-sample'), path.join(root, 'aa-graphql'), { recursive: true });
  fs.cpSync(restOnly, path.join(root, 'bb-rest'), { recursive: true });
  // Named so that the walk reaches it first: it used to use up the whole limit.
  const big = path.join(root, 'zz-big', 'src', 'main', 'java', 'com', 'example', 'big');
  fs.mkdirSync(big, { recursive: true });
  fs.writeFileSync(path.join(root, 'zz-big', 'pom.xml'), '<project><modelVersion>4.0.0</modelVersion><artifactId>big</artifactId></project>');
  for (let i = 0; i < bigFiles; i += 1) fs.writeFileSync(path.join(big, `C${i}.java`), `package com.example.big; class C${i} {}\n`);
  return root;
}

test('a large project does not hide the projects after it (the GraphQL service was missing from the list)', (t) => {
  const root = bigParent(t, 5200);
  const found = projectFinder.findProjects(root, null, {});
  const names = found.projects.map((p) => p.name).sort();
  assert.deepEqual(names, ['alerts-service', 'books-service']);
  const graphql = found.projects.find((p) => p.name === 'books-service');
  assert.deepEqual(graphql.stacks.map((s) => s.id), ['graphql']);
  assert.equal(graphql.operations, 3);
});

test('a project with more files than the per-project limit is read in part, and the list says so', (t) => {
  const root = bigParent(t, 6100);
  const found = projectFinder.findProjects(root, null, {});
  assert.deepEqual(found.projects.map((p) => p.name).sort(), ['alerts-service', 'books-service']);
  assert.ok(found.notes.some((note) => /more than 6000 files/.test(note)), JSON.stringify(found.notes));
});
