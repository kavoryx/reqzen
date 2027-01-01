// Scanner behaviour found by the sample projects: parameter names, constants, Python and Express request use, Django urls.py, service names.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scanControllerSource, stringConstants } = require('../lib/controllerScanner');
const { scanSource, readNearFile } = require('../lib/sourceScanner');
const { SPRING } = require('../lib/scanRules');
const { readServiceName } = require('../lib/springName');

const spring = (source, extra = {}) => scanControllerSource(source, { file: 'C.java', rules: SPRING, serviceName: 's', serviceId: 's', ...extra }).operations;
const params = (op) => op.definition.operation.parameters.map((p) => `${p.in}:${p.name}${p.required ? '*' : ''}`);
const py = (source, file = 'app/main.py', extra = {}) => scanSource(source, { file, serviceName: 's', serviceId: 's', ...extra });
const temp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-gaps-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

test('Spring: a parameter without a name takes the Java name, and defaultValue makes it optional', () => {
  const [op] = spring('@RestController class C { @GetMapping("/a") String a(@RequestParam(defaultValue = "0") int page, @RequestParam(required = false) String q, @RequestParam("size") int n, @RequestHeader(value = "X-Id", defaultValue = "none") String id) { return null; } }');
  assert.deepEqual(params(op), ['query:page', 'query:q', 'query:size*', 'header:X-Id']);
});

test('Spring: constants in a path are read, in the same file and from another file of the project', () => {
  const same = spring('class Paths { static final String BASE = "/shop/v1"; static final String ITEMS = BASE + "/items"; }\n@RestController @RequestMapping(Paths.BASE) class C { @GetMapping(Paths.ITEMS) String a() { return null; } @PostMapping(BASE + "/x") void b() {} }');
  assert.deepEqual(same.map((o) => `${o.httpMethod} ${o.pathTemplate}`), ['GET /shop/v1/shop/v1/items', 'POST /shop/v1/shop/v1/x']);
  const other = spring('@RestController @RequestMapping(Paths.BASE) class C { @GetMapping("/x") void c() {} }', { constants: { BASE: '/from/another/file' } });
  assert.equal(other[0].pathTemplate, '/from/another/file/x');
  assert.deepEqual(stringConstants('static final String A = "/a"; static final String B = A + "/b"; const val C = "/c"'), { A: '/a', B: '/a/b', C: '/c' });
});

test('Spring: a name that is not a known constant is left alone', () => {
  const [op] = spring('@RestController class C { @GetMapping(Unknown.PATH) void a() {} @GetMapping("/ok") void b() {} }');
  assert.ok(op);
});

test('FastAPI: query and header parameters and a model body come from the signature; Depends is not a parameter', () => {
  const source = [
    'from fastapi import APIRouter, Depends, Header, Query', 'router = APIRouter(prefix="/p")',
    '@router.get("/items/{item_id}")', 'def one(item_id: int, verbose: bool = False, limit: int = Query(...), x_request_id: str = Header(None), db=Depends(get_db)):', '    pass',
    '@router.post("/items")', 'def add(item: ItemIn, user=Depends(current_user)):', '    pass',
    '@router.put("/items/{item_id}")', 'def change(item_id: str, item: ItemIn = Body(...)):', '    pass',
  ].join('\n');
  const ops = py(source).operations;
  assert.deepEqual(params(ops[0]), ['path:item_id*', 'query:verbose', 'query:limit*', 'header:x-request-id']);
  assert.equal(ops[0].definition.operation.parameters[0].schema.type, 'integer');
  assert.ok(ops[1].definition.operation.requestBody);
  assert.deepEqual(params(ops[1]), []);
  assert.ok(ops[2].definition.operation.requestBody);
});

test('FastAPI: the default of a scalar makes it optional', () => {
  const ops = py(['from fastapi import FastAPI', 'app = FastAPI()', '@app.get("/a")', 'def a(page: int = 0, name: str = None, must: str):', '    pass'].join('\n')).operations;
  assert.deepEqual(params(ops[0]), ['query:page', 'query:name', 'query:must*']);
});

test('Flask: query parameters, headers and a JSON body are read from request in the handler', () => {
  const source = [
    'from flask import Flask, request', 'app = Flask(__name__)',
    '@app.route("/a", methods=["POST"])', 'def a():', '    q = request.args.get("q")', '    k = request.headers["X-Key"]', '    return request.get_json()',
    '@app.route("/b")', 'def b():', '    return "x"',
  ].join('\n');
  const ops = py(source).operations;
  assert.deepEqual(params(ops[0]), ['query:q', 'header:X-Key']);
  assert.ok(ops[0].definition.operation.requestBody);
  assert.deepEqual(params(ops[1]), []);
  assert.equal(ops[1].definition.operation.requestBody, undefined);
});

test('Express: inline and named handlers are read for query, header and body; a GET never gets a body', () => {
  const source = [
    "const express = require('express'); const app = express();",
    "app.get('/a', (req, res) => { const { role, page } = req.query; res.json(req.body); });",
    "app.post('/b', handle);", "app.get('/c', (req, res) => res.json(req.get('X-Key')));",
    'function handle(req, res) { res.json({ q: req.query["term"], b: req.body }); }',
  ].join('\n');
  const ops = scanSource(source, { file: 'routes.js', serviceName: 's', serviceId: 's' }).operations;
  assert.deepEqual(params(ops[0]), ['query:role', 'query:page']);
  assert.equal(ops[0].definition.operation.requestBody, undefined);
  assert.deepEqual(params(ops[1]), ['query:term']);
  assert.ok(ops[1].definition.operation.requestBody);
  assert.deepEqual(params(ops[2]), ['header:X-Key']);
});

test('Django: routes, converters, methods and request use are read from urls.py and the views.py next to it', (t) => {
  const dir = temp(t);
  fs.writeFileSync(path.join(dir, 'urls.py'), 'from django.urls import path, re_path, include\nurlpatterns = [\n  path("a/<int:pk>/", views.one),\n  re_path(r"^b/(?P<slug>[\\w-]+)/$", views.Two.as_view()),\n  path("c/", include("x.urls")),\n  path("d/", views.missing),\n]\n');
  fs.writeFileSync(path.join(dir, 'views.py'), 'import json\n@require_http_methods(["GET", "POST"])\ndef one(request, pk):\n    q = request.GET.get("q")\n    return json.loads(request.body)\n\nclass Two(View):\n    def get(self, request, slug):\n        pass\n    def delete(self, request, slug):\n        pass\n');
  const file = path.join(dir, 'urls.py');
  const r = py(fs.readFileSync(file, 'utf8'), 'urls.py', { readNear: readNearFile(file) });
  assert.deepEqual(r.operations.map((o) => `${o.httpMethod} ${o.pathTemplate}`), ['GET /a/{pk}', 'POST /a/{pk}', 'GET /b/{slug}', 'DELETE /b/{slug}', 'GET /d']);
  assert.equal(r.operations[0].definition.operation.parameters[0].schema.type, 'integer');
  assert.deepEqual(params(r.operations[0]), ['path:pk*', 'query:q']);
  assert.ok(r.operations[1].definition.operation.requestBody);
  assert.ok(r.problems.some((p) => /include\(\) is not followed/.test(p)));
  assert.ok(r.problems.some((p) => /views\.missing|missing/.test(p) && /GET is assumed/.test(p)));
});

test('Django: without a readable views.py every route is GET and says so', () => {
  const r = py('urlpatterns = [path("x/", views.x)]\nfrom django.urls import path', 'urls.py');
  assert.deepEqual(r.operations.map((o) => `${o.httpMethod} ${o.pathTemplate}`), ['GET /x']);
  assert.equal(r.problems.length, 1);
});

test('readNearFile only reads a plain file name next to the scanned file', (t) => {
  const dir = temp(t);
  fs.writeFileSync(path.join(dir, 'views.py'), 'ok');
  fs.writeFileSync(path.join(path.dirname(dir), 'reqzen-outside.txt'), 'secret');
  t.after(() => fs.rmSync(path.join(path.dirname(dir), 'reqzen-outside.txt'), { force: true }));
  const read = readNearFile(path.join(dir, 'urls.py'));
  assert.equal(read('views.py'), 'ok');
  assert.equal(read('../reqzen-outside.txt'), '');
  assert.equal(read(path.join(path.dirname(dir), 'reqzen-outside.txt')), '');
  assert.equal(read('nothing.py'), '');
});

test('service name: Spring name first, then package.json (scope dropped), pyproject.toml and setup.cfg, else null', (t) => {
  const dir = temp(t);
  const make = (name, files) => { const d = path.join(dir, name); fs.mkdirSync(d); for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(d, f), text); return d; };
  assert.equal(readServiceName(make('a', { 'package.json': '{"name":"@acme/orders-api"}' })), 'orders-api');
  assert.equal(readServiceName(make('b', { 'pyproject.toml': '[build-system]\nname = "no"\n[project]\nname = "billing-svc"\n' })), 'billing-svc');
  assert.equal(readServiceName(make('c', { 'setup.cfg': '[metadata]\nname = shipping_svc\n' })), 'shipping_svc');
  assert.equal(readServiceName(make('d', { 'package.json': '{ not json' })), null);
  assert.equal(readServiceName(make('e', { 'package.json': '{"name":"has space"}' })), null);
  assert.equal(readServiceName(make('f', { 'package.json': '{"name":"from-node"}', 'src.txt': '' })), 'from-node');
  assert.equal(readServiceName(make('g', {})), null);
});
