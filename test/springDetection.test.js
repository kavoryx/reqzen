const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scanSource } = require('../lib/sourceScanner');
const { findProjects } = require('../lib/projectFinder');
const localScan = require('../lib/localScan');
const { readSpringProperties, resolvePlaceholders } = require('../lib/springProperties');

const sample = path.join(__dirname, 'fixtures', 'spring-placeholder-sample');
const paths = (ops) => ops.map((o) => `${o.httpMethod} ${o.pathTemplate}`).sort();

function scan(source, extra = {}) {
  return scanSource(source, { file: 'C.java', serviceName: 's', serviceId: 'x', ...extra });
}

test('a class path with a ${...} setting still marks the class as a controller', () => {
  const result = scan('package p;\n@RestController\n@RequestMapping("/api/${version}/items")\npublic class C { @GetMapping("/{id}") String g(@PathVariable String id) { return id; } }');
  assert.deepEqual(result.controllers, ['C']);
  assert.deepEqual(paths(result.operations), ['GET /api/{version}/items/{id}']);
});

test('a ";" or "}" inside an annotation string does not hide the class annotations', () => {
  const semicolon = scan('package p;\n@RestController\n@RequestMapping(value = "/a", produces = "application/json;charset=UTF-8")\npublic class C { @GetMapping("/x") String g() { return ""; } }');
  assert.deepEqual(paths(semicolon.operations), ['GET /a/x']);
  const array = scan('package p;\n@RestController\n@RequestMapping({"/a", "/b"})\npublic class C { @GetMapping("/x") String g() { return ""; } }');
  assert.deepEqual(paths(array.operations), ['GET /a/x', 'GET /b/x']);
});

test('a real class end before the next class still separates their annotations', () => {
  const result = scan('package p;\npublic class Helper { void m() { } }\n@RestController\n@RequestMapping("/b")\npublic class C { @GetMapping("/x") String g() { return ""; } }\nclass Plain { }');
  assert.deepEqual(result.controllers, ['C']);
  assert.deepEqual(paths(result.operations), ['GET /b/x']);
});

test('settings are read from application.yml and application.properties', () => {
  const props = readSpringProperties(sample);
  assert.equal(props.get('version'), 'v1');
  assert.equal(props.get('spring.application.name'), 'alerts-service');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-props-'));
  try {
    fs.mkdirSync(path.join(dir, 'src', 'main', 'resources'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'main', 'resources', 'application.properties'), '# c\r\napi.base = /svc \r\nname=x\r\n');
    assert.equal(readSpringProperties(dir).get('api.base'), '/svc');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('placeholders take the project value, then the default, then stay as a path value', () => {
  const props = new Map([['version', 'v2']]);
  assert.deepEqual(resolvePlaceholders('/a/${version}/b', props), { path: '/a/v2/b', unresolved: [] });
  assert.deepEqual(resolvePlaceholders('/a/${other:v9}/b', props), { path: '/a/v9/b', unresolved: [] });
  assert.deepEqual(resolvePlaceholders('/a/${other}/b', props), { path: '/a/{other}/b', unresolved: ['other'] });
  assert.deepEqual(resolvePlaceholders('/plain', null), { path: '/plain', unresolved: [] });
});

test('an unknown placeholder becomes a path parameter the request builder asks for', () => {
  const result = scan('package p;\n@RestController\n@RequestMapping("/api/${tenant}/items")\npublic class C { @GetMapping("/list") String g() { return ""; } }');
  const [op] = result.operations;
  assert.equal(op.pathTemplate, '/api/{tenant}/items/list');
  assert.deepEqual(op.definition.pathParameters.map((p) => p.name), ['tenant']);
});

test('the project finder lists the sample project with all its endpoints', () => {
  const found = findProjects(sample, null);
  assert.equal(found.projects.length, 1);
  assert.equal(found.projects[0].name, 'alerts-service');
  assert.equal(found.projects[0].operations, 4);
  assert.match(found.projects[0].manifest, /Spring Boot/);
});

test('the scan resolves the version setting in every path', () => {
  const built = localScan.buildFromFolders([{ folder: sample, service: 'alerts-service', label: 'x' }], {});
  const snapshot = JSON.parse(built.text);
  const ops = snapshot.operations || snapshot.services.flatMap((s) => s.operations);
  assert.deepEqual(paths(ops), ['GET /alerts-service/v1/alerts/{alertId}', 'GET /health/ping', 'GET /status/ping', 'POST /alerts-service/v1/alerts/process']);
});

test('deeply nested Java packages are still read', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-deep-'));
  try {
    const deep = path.join(dir, 'src', 'main', 'java', ...'com.example.company.product.area.module.api.rest.v1.controller.impl.extra'.split('.'));
    fs.mkdirSync(deep, { recursive: true });
    fs.writeFileSync(path.join(dir, 'pom.xml'), '<project><artifactId>deep</artifactId></project>');
    fs.writeFileSync(path.join(deep, 'C.java'), 'package p;\n@RestController\npublic class C { @GetMapping("/x") String g() { return ""; } }');
    assert.equal(findProjects(dir, null).projects[0].operations, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('when nothing is found the answer says what was looked at', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-empty-'));
  try {
    const src = path.join(dir, 'src', 'main', 'java', 'p');
    fs.mkdirSync(src, { recursive: true });
    fs.writeFileSync(path.join(dir, 'pom.xml'), '<project><artifactId>svc</artifactId></project>');
    fs.writeFileSync(path.join(src, 'Util.java'), 'package p;\npublic class Util { }');
    let found = findProjects(dir, null);
    assert.equal(found.projects.length, 0);
    assert.match(found.reasons[0], /1 source file\(s\) read, but no controller class/);
    fs.writeFileSync(path.join(src, 'C.java'), 'package p;\n@RestController\npublic class C { }');
    found = findProjects(dir, null);
    assert.match(found.reasons[0], /controller class\(es\) found, but none has an endpoint mapping/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
