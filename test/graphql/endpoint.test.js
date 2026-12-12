const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { detectEndpoint, readYaml, readProperties } = require('../../lib/graphql/endpoint');
const { GRAPHQL_PRESETS } = require('../../lib/graphql/rules');

const dir = path.join(__dirname, '..', 'fixtures', 'graphql', 'config');
const files = () => fs.readdirSync(dir).map((name) => ({ path: `config/${name}`, text: fs.readFileSync(path.join(dir, name), 'utf8') }));
const only = (...names) => files().filter((f) => names.some((n) => f.path.endsWith(n)));
const dgsEndpoint = GRAPHQL_PRESETS['graphql-dgs'].endpoint;
const rules = (extra) => ({ defaultPath: '/graphql', propertyKeys: ['spring.graphql.http.path', 'dgs.graphql.path'], propertyFiles: ['application.yml', 'application.properties', 'application-*.properties', 'dgs.yml'], tryTrailingSlash: true, ...extra });

test('YAML: nested key, quotes and trailing comment; the first document wins over profiles', () => {
  const e = detectEndpoint(only('application.yml'), dgsEndpoint);
  assert.equal(e.path, '/api/graphql');
  assert.equal(e.source, 'application.yml');
  assert.equal(e.key, 'spring.graphql.http.path');
  assert.equal(e.contextPath, '/shop');
  assert.equal(e.tryTrailingSlash, true);
});

test('defaults: no files, no matching key, unusable input', () => {
  for (const input of [[], null, undefined, [null, {}, { path: 5, text: 5 }], only('env-only.properties')]) {
    const e = detectEndpoint(input, dgsEndpoint);
    assert.equal(e.path, '/graphql');
    assert.equal(e.source, 'default');
  }
  assert.equal(detectEndpoint([], null).path, '/graphql');
  assert.equal(detectEndpoint([], { defaultPath: 'x/y' }).path, '/x/y');
});

test('properties files, profile files and file order (application.yml before application-*.properties)', () => {
  assert.equal(detectEndpoint(only('application-prod.properties'), rules()).path, '/prod/graphql');
  const both = detectEndpoint(files(), rules());
  assert.equal(both.file, 'config/application.yml');
});

test('relaxed binding: upper-case environment style names and placeholder defaults', () => {
  const e = detectEndpoint(only('application-relaxed.properties'), rules({ propertyFiles: ['application-relaxed.properties'] }));
  assert.equal(e.path, '/from-default');
});

test('a value set only from an environment variable is a note, not an error', () => {
  const e = detectEndpoint(only('env-only.properties'), rules({ propertyFiles: ['env-only.properties'] }));
  assert.equal(e.path, '/graphql');
  assert.match(e.notes[0], /environment variable \(Data unavailable\)/);
});

test('second key (dgs.graphql.path) is used when the first is absent; leading slash is added', () => {
  const e = detectEndpoint(only('dgs.yml'), rules());
  assert.equal(e.path, '/graphql-dgs');
  assert.equal(e.key, 'dgs.graphql.path');
  assert.equal(e.source, 'dgs.yml');
});

test('key order in the rule decides when several keys exist', () => {
  const text = 'spring:\n  graphql:\n    http:\n      path: /a\ndgs:\n  graphql:\n    path: /b\n';
  const f = [{ path: 'application.yml', text }];
  assert.equal(detectEndpoint(f, rules()).path, '/a');
  assert.equal(detectEndpoint(f, rules({ propertyKeys: ['dgs.graphql.path', 'spring.graphql.http.path'] })).path, '/b');
});

test('bad values are ignored: spaces, full URLs, parent folders', () => {
  for (const value of ['not a path', 'http://x/y', '/../etc']) {
    const e = detectEndpoint([{ path: 'application.properties', text: `spring.graphql.http.path=${value}` }], rules());
    assert.equal(e.path, '/graphql', value);
  }
});

test('readers: comments, tabs, continuation lines, block scalars, lists and garbage', () => {
  assert.deepEqual(readYaml('a:\n  b: 1 # note\n  c: "x: y"\nlist:\n  - a\n  - b\ntext: |\n  hello\nz: 9').map((e) => [e.key, e.value]), [['a.b', '1'], ['a.c', 'x: y'], ['z', '9']]);
  assert.deepEqual(readProperties('# c\n! c\na=1\nb : two\nlong=one\\\n  two\n\n').map((e) => [e.key, e.value]), [['a', '1'], ['b', 'two'], ['long', 'onetwo']]);
  for (const junk of ['', '\u0000', ':::', '---\n---\n', '  - - -', 'a: [', '\t\tx: y']) {
    assert.doesNotThrow(() => readYaml(junk));
    assert.doesNotThrow(() => readProperties(junk));
  }
});
