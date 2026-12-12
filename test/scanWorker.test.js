const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runScan } = require('../lib/scanRunner');
const scanRules = require('../lib/scanRules');

const rules = scanRules.SPRING;
const makeProject = (files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'scanw-'));
  for (let i = 0; i < files; i += 1) {
    fs.mkdirSync(path.join(dir, 'src/main'), { recursive: true });
    fs.writeFileSync(path.join(dir, `src/main/C${i}.java`), `@RestController\n@RequestMapping("/c${i}/v1")\npublic class C${i} {\n  @GetMapping("/items/{id}")\n  public String get(@PathVariable String id) { return id; }\n}\n`);
  }
  return dir;
};

test('a scan runs in a worker and returns the catalog', async () => {
  const dir = makeProject(3);
  const built = await runScan({ sources: [{ folder: dir, service: 'demo', label: 'demo' }], rules });
  assert.equal(built.report.operationCount, 3);
  assert.ok(typeof built.text === 'string');
});

test('cancel stops the worker', async () => {
  const dir = makeProject(2000);
  const controller = new AbortController();
  const promise = runScan({ sources: [{ folder: dir, service: 'demo' }], rules, signal: controller.signal });
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(promise, { code: 'cancelled' });
});

test('an already-cancelled signal never starts', async () => {
  const controller = new AbortController(); controller.abort();
  await assert.rejects(runScan({ sources: [], rules, signal: controller.signal }), { code: 'cancelled' });
});

test('a scan that runs too long is terminated by the budget', async () => {
  const slow = path.join(os.tmpdir(), `slow-worker-${process.pid}.js`);
  fs.writeFileSync(slow, 'while (true) {}');
  const t = Date.now();
  await assert.rejects(runScan({ sources: [], rules, budgetMs: 300, workerFile: slow }), { code: 'timeout' });
  assert.ok(Date.now() - t < 3000);
});

test('the main thread stays responsive during a large scan', async () => {
  const dir = makeProject(3000);
  let worst = 0; let last = Date.now();
  const timer = setInterval(() => { const now = Date.now(); worst = Math.max(worst, now - last - 10); last = now; }, 10);
  await runScan({ sources: [{ folder: dir, service: 'demo' }], rules });
  clearInterval(timer);
  assert.ok(worst < 100, `event loop was blocked for ${worst} ms`);
});

test('a failing worker reports scan-failed', async () => {
  const bad = path.join(os.tmpdir(), `bad-worker-${process.pid}.js`);
  fs.writeFileSync(bad, 'throw new Error("boom")');
  await assert.rejects(runScan({ sources: [], rules, workerFile: bad }), { code: 'scan-failed' });
});
