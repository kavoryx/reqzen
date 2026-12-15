const test = require('node:test');
const assert = require('node:assert/strict');
const { detectGraphql, stackOfRules, isCandidateFile } = require('../../lib/graphql/detect');
const scanRules = require('../../lib/scanRules');

const f = (path, text) => ({ path, text });

test('nothing GraphQL: nothing detected, and bad input never throws', () => {
  assert.equal(detectGraphql({ files: [f('src/A.java', 'class A {}')] }).detected, false);
  assert.equal(detectGraphql(null).detected, false);
  assert.equal(detectGraphql({ files: 'x' }).detected, false);
  assert.equal(detectGraphql({ files: [{ path: 'a.java' }] }).detected, false);
});

test('Spring for GraphQL is recognised from the dependency, the annotations and the config key', () => {
  const r = detectGraphql({ files: [
    f('pom.xml', '<artifactId>spring-boot-starter-graphql</artifactId>'),
    f('src/main/java/A.java', 'import org.springframework.graphql.data.method.annotation.QueryMapping;\n@QueryMapping public X x() {}'),
    f('src/main/resources/application.yml', 'spring:\n  graphql:\n    path: /g'),
    f('src/main/resources/graphql/s.graphqls', 'type Query { x: Int }'),
  ] });
  assert.equal(r.stack, 'spring-graphql');
  assert.equal(r.presetId, 'graphql-spring');
  assert.equal(r.confidence, 'high');
  assert.ok(r.signals.some((s) => s.kind === 'dependency') && r.signals.some((s) => s.kind === 'source') && r.signals.some((s) => s.kind === 'config'));
  assert.match(r.reason, /Spring for GraphQL/);
});

test('Netflix DGS is recognised and beats a plain schema', () => {
  const r = detectGraphql({ files: [f('A.kt', '@DgsComponent class A { @DgsQuery fun x() = 1 }'), f('s.graphqls', 'type Query { x: Int }')] });
  assert.equal(r.stack, 'dgs');
  assert.equal(r.presetId, 'graphql-dgs');
});

test('DGS and Spring for GraphQL together: the stack that is used in code wins over the one that is only installed', () => {
  const r = detectGraphql({ buildFiles: [f('pom.xml', 'spring-boot-starter-graphql graphql-dgs')], files: [f('A.java', '@DgsComponent class A { @DgsQuery X x() {} }')] });
  assert.equal(r.stack, 'dgs');
  assert.equal(r.candidates[0].stack, 'dgs');
  assert.ok(r.candidates.some((c) => c.stack === 'spring-graphql'));
});

test('schema files alone suggest the schema-only preset; NestJS needs TypeScript', () => {
  assert.equal(detectGraphql({ files: [f('a.graphqls', 'type Query { a: Int }')] }).presetId, 'graphql-sdl');
  assert.equal(detectGraphql({ files: [f('a.java', "import '@nestjs/graphql';")] }).detected, false, 'a Java file never counts as NestJS');
  const nest = detectGraphql({ files: [f('package.json', '{"dependencies":{"@nestjs/graphql":"1"}}'), f('r.ts', "import { Query } from '@nestjs/graphql';")] });
  assert.equal(nest.stack, 'nestjs');
});

test('a byte order mark and Windows line endings do not hide the evidence', () => {
  const r = detectGraphql({ files: [f('src\\main\\A.java', '﻿import org.springframework.graphql.data.method.annotation.QueryMapping;\r\n@QueryMapping\r\n'), f('src\\main\\resources\\application.yml', '﻿spring.graphql.path: /g\r\n')] });
  assert.equal(r.stack, 'spring-graphql');
  assert.ok(r.signals.every((s) => !s.file.includes('\\')), 'paths are reported with "/"');
});

test('stackOfRules agrees with every built-in preset, and refuses non-GraphQL rules', () => {
  const expected = { 'graphql-dgs': 'dgs', 'graphql-spring': 'spring-graphql', 'graphql-nestjs': 'nestjs', 'graphql-kotlin': 'kotlin', 'graphql-sdl': 'sdl' };
  for (const [id, preset] of Object.entries(scanRules.GRAPHQL_PRESETS)) assert.equal(stackOfRules(scanRules.validate(preset).value), expected[id], id);
  assert.equal(stackOfRules(scanRules.validate(scanRules.SPRING).value), null);
  assert.equal(stackOfRules(null), null);
});

test('only candidate files are read', () => {
  for (const name of ['A.java', 'B.kt', 'c.ts', 'd.graphqls', 'e.gqls', 'application.yml', 'application-dev.properties', 'pom.xml', 'build.gradle.kts', 'package.json']) assert.ok(isCandidateFile(name), name);
  for (const name of ['readme.md', 'logo.png', 'a.js']) assert.ok(!isCandidateFile(name), name);
});
