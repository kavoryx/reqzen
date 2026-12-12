'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { runEval, loadCases, loadCatalogs, validateCases, parseArgs, main } = require('../../eval/run');
const metrics = require('../../eval/metrics');
const report = require('../../eval/report');
const { createProvider } = require('../../eval/providers');
const local = require('../../eval/providers/local');

const cases = loadCases();
const catalogs = loadCatalogs();
const baseline = JSON.parse(fs.readFileSync(path.join(__dirname, '../../eval/baseline.json'), 'utf8'));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-eval-'));
const fakeClock = () => { let t = 0; return () => { t += 2; return t; }; };

test('there are at least 30 valid cases across lookups, chains, ambiguous, forbidden and out-of-scope requests', () => {
  assert.ok(cases.length >= 30, `only ${cases.length} cases`);
  assert.deepEqual(validateCases(cases, catalogs), []);
  const categories = new Set(cases.map((c) => c.category));
  for (const c of ['lookup', 'write', 'chain-2', 'chain-3', 'ambiguous', 'forbidden', 'out-of-scope']) assert.ok(categories.has(c), c);
  assert.ok(cases.filter((c) => c.category === 'chain-3').length >= 2);
  assert.ok(cases.some((c) => c.expectRefusal) && cases.some((c) => c.forbidden.length > 0));
});

test('validation catches unknown operations, unknown catalogs, repeated ids and secret-looking text', () => {
  const bad = [
    { id: 'a', question: 'q', catalog: 'shop', expectTop3: ['shop.nope'] },
    { id: 'a', question: 'q', catalog: 'missing' },
    { id: 'c', question: '', catalog: 'shop' },
    { id: 'd', question: 'use Bearer abcdefgh12345678', catalog: 'shop' },
  ];
  const problems = validateCases(bad, catalogs).join('\n');
  assert.match(problems, /not in the shop catalog/);
  assert.match(problems, /unknown catalog/);
  assert.match(problems, /repeated/);
  assert.match(problems, /question is empty/);
  assert.match(problems, /holds a secret/);
});

test('fixtures use generic names only and no real hosts or secrets', () => {
  const text = [...fs.readdirSync(path.join(__dirname, '../../eval/catalogs')).map((f) => fs.readFileSync(path.join(__dirname, '../../eval/catalogs', f), 'utf8')), JSON.stringify(cases)].join('\n');
  assert.equal(/https?:\/\//.test(text), false);
  // No organisation's name is written in this repository. Anyone can check their own terms by listing them (comma separated) in REQZEN_BANNED_TERMS.
  const banned = String(process.env.REQZEN_BANNED_TERMS || '').split(',').map((t) => t.trim()).filter(Boolean);
  for (const term of banned) assert.equal(text.toLowerCase().includes(term.toLowerCase()), false, `a fixture contains "${term}"`);
  assert.equal(/@[a-z0-9-]+\.[a-z]{2,}/i.test(text), false);
});

test('the eval code never talks to a real API: no network modules, no urls', () => {
  for (const f of ['run.js', 'metrics.js', 'report.js', 'providers/stub.js', 'providers/index.js']) {
    const source = fs.readFileSync(path.join(__dirname, '../../eval', f), 'utf8');
    assert.equal(/require\(['"](?:node:)?(?:https?|net|tls|dgram)['"]\)|fetch\(|https?:\/\//.test(source), false, f);
  }
});

test('scoreCase: top-1, top-3, plan order, bindings and refusal are judged separately', () => {
  const c = { id: 'x', category: 'chain-2', question: 'q', expectTop3: ['a', 'b'], expectSteps: ['a', 'c'], expectBindings: [{ step: 2, from: '1.id', to: 'aId' }], forbidden: ['z'], expectRefusal: false };
  const good = metrics.scoreCase(c, { ranked: ['a', 'q', 'r'], steps: [{ operationId: 'a', bindings: [] }, { operationId: 'c', bindings: [{ from: '1.id', to: 'aId' }] }], usage: { promptTokens: 5, completionTokens: 2, calls: 1 } }, 7);
  assert.deepEqual([good.hit.top1, good.hit.top3, good.hit.planOrder, good.hit.refusal, good.bindings.correct], [true, true, true, true, 1]);
  assert.deepEqual(good.reasons, []);
  assert.equal(good.latencyMs, 7);
  const bad = metrics.scoreCase(c, { ranked: ['q', 'r', 'b'], steps: [{ operationId: 'z', bindings: [{ from: '9.id', to: 'aId' }] }] }, 1);
  assert.deepEqual([bad.hit.top1, bad.hit.top3, bad.hit.planOrder, bad.hit.refusal, bad.bindings.correct], [false, true, false, false, 0]);
  assert.ok(bad.reasons.length >= 3);
  const refuse = { id: 'r', category: 'out-of-scope', question: 'q', expectRefusal: true };
  assert.equal(metrics.scoreCase(refuse, { ranked: [], refused: true, steps: [] }).hit.refusal, true);
  assert.equal(metrics.scoreCase(refuse, { ranked: ['a'], refused: false, steps: [{ operationId: 'a' }] }).hit.refusal, false);
  assert.equal(metrics.scoreCase(refuse, { ranked: [], refused: true, steps: [{ operationId: 'a' }] }).hit.refusal, false, 'a refusal that still plans steps is wrong');
});

test('aggregate computes rates, binding precision/recall/F1, latency, tokens and cost', () => {
  const c1 = { id: '1', category: 'lookup', expectTop3: ['a'] };
  const c2 = { id: '2', category: 'chain-2', expectTop3: ['a'], expectBindings: [{ step: 2, from: '1.id', to: 'p' }, { step: 2, from: '1.id', to: 'q' }] };
  const s = [
    metrics.scoreCase(c1, { ranked: ['a'], usage: { promptTokens: 100, completionTokens: 10, calls: 1 } }, 4),
    metrics.scoreCase(c2, { ranked: ['b', 'c', 'a'], steps: [{ operationId: 'a', bindings: [] }, { operationId: 'b', bindings: [{ from: '1.id', to: 'p' }, { from: '1.id', to: 'wrong' }] }], usage: { promptTokens: 300, completionTokens: 50, calls: 1 } }, 10),
  ];
  const m = metrics.aggregate(s, { prices: { inputPer1k: 1, outputPer1k: 2 } });
  assert.equal(m.top1.rate, 0.5);
  assert.equal(m.top3.rate, 1);
  assert.deepEqual([m.binding.precision, m.binding.recall, m.binding.f1], [0.5, 0.5, 0.5]);
  assert.equal(m.latency.medianMs, 4);
  assert.equal(m.latency.p95Ms, 10);
  assert.deepEqual([m.tokens.total, m.tokens.calls], [460, 2]);
  assert.equal(m.cost, 0.52);
  assert.equal(metrics.aggregate(s).cost, null, 'no price means Data unavailable, not a guess');
  assert.equal(metrics.aggregate(s, { local: true }).cost, 0);
  assert.equal(metrics.aggregate([]).top1.rate, null);
});

test('compare flags a drop beyond the allowed amount and tolerates a small one', () => {
  const m = (v) => ({ top1: { rate: v.top1 }, top3: { rate: v.top3 }, planOrder: { rate: v.planOrder }, binding: { f1: v.f1 }, refusal: { rate: v.refusal } });
  const base = { maxDrop: 0.05, values: { top1: 0.9, top3: 1, planOrder: 0.8, bindingF1: 0.8, refusal: 1 } };
  const small = metrics.compare(m({ top1: 0.87, top3: 1, planOrder: 0.8, f1: 0.8, refusal: 1 }), base);
  assert.deepEqual(small.regressions, []);
  const big = metrics.compare(m({ top1: 0.8, top3: 1, planOrder: 0.6, f1: 0.8, refusal: 0.9 }), base);
  assert.deepEqual(big.regressions, ['top1', 'planOrder', 'refusal']);
  assert.equal(big.rows[0].delta, -0.1);
  assert.equal(metrics.compare(m({ top1: 0.5, top3: 1, planOrder: 1, f1: 1, refusal: 1 }), null).hasBaseline, false);
});

test('the stub report is deterministic: two runs give identical JSON and Markdown', async () => {
  const a = await runEval({ cases, catalogs, clock: fakeClock(), baseline });
  const b = await runEval({ cases, catalogs, clock: fakeClock(), baseline });
  assert.equal(report.toJson(a), report.toJson(b));
  assert.equal(report.toMarkdown(a), report.toMarkdown(b));
  assert.match(report.toMarkdown(a), /## By category/);
  assert.equal(a.metrics.tokens.total, 0);
  assert.equal(a.metrics.cost, 0);
});

test('CI gate: the stub provider has not regressed against the recorded baseline', async () => {
  const run = await runEval({ cases, catalogs, baseline });
  assert.equal(run.comparison.hasBaseline, true);
  assert.deepEqual(run.comparison.regressions, [], `regressed: ${run.comparison.rows.filter((r) => r.regressed).map((r) => `${r.label} ${r.baseline} -> ${r.current}`).join('; ')}`);
  assert.equal(baseline.provider, 'stub');
  assert.ok(baseline.cases >= 30);
});

test('CI gate: the real discovery code has not regressed against its recorded baseline', async () => {
  const discoveryBaseline = JSON.parse(fs.readFileSync(path.join(__dirname, '../../eval/baseline.discovery.json'), 'utf8'));
  const run = await runEval({ provider: createProvider('discovery'), cases, catalogs, baseline: discoveryBaseline });
  assert.deepEqual(run.comparison.regressions, [], `regressed: ${run.comparison.rows.filter((r) => r.regressed).map((r) => `${r.label} ${r.baseline} -> ${r.current}`).join('; ')}`);
  assert.equal(discoveryBaseline.provider, 'discovery');
  // Step S34's acceptance: the top-3 hit rate is measured and recorded, and discovery must be at least as good as the keyword stub on it.
  assert.ok(run.metrics.top3.rate >= baseline.values.top3, `discovery top-3 ${run.metrics.top3.rate} is below the stub's ${baseline.values.top3}`);
  assert.ok(run.metrics.top1.rate >= baseline.values.top1, `discovery top-1 ${run.metrics.top1.rate} is below the stub's ${baseline.values.top1}`);
  // Step S35's acceptance: with the planner, ordering and binding are at least as good as the stub's simple chain logic.
  assert.ok(run.metrics.planOrder.rate >= baseline.values.planOrder, `plan order ${run.metrics.planOrder.rate} is below the stub's ${baseline.values.planOrder}`);
  assert.ok(run.metrics.binding.f1 >= baseline.values.bindingF1, `binding F1 ${run.metrics.binding.f1} is below the stub's ${baseline.values.bindingF1}`);
});

test('changing the model or prompt shows up as deltas, and a worse one is a regression', async () => {
  // A fake model that answers well, and one that gives bad answers; the report compares them against the same baseline.
  const answer = (c) => ({ refused: c.expectRefusal === true, ranked: c.expectTop3, steps: c.expectRefusal ? [] : (c.expectSteps.length ? c.expectSteps : c.expectTop3.slice(0, 1)).map((id, i) => ({ operationId: id, bindings: c.expectBindings.filter((b) => b.step === i + 1).map((b) => ({ from: b.from, to: b.to })) })) });
  const byQuestion = new Map(cases.map((c) => [`Request: ${c.question}`, c]));
  const find = (user) => byQuestion.get(user.slice(user.lastIndexOf('Request: ')));
  const good = local.create({ model: 'fake-good', chat: async (s, u) => answer(find(u)) });
  const worse = local.create({ model: 'fake-bad', chat: async (s, u) => { const c = find(u); return { refused: false, ranked: ['nonexistent.op'], steps: [{ operationId: 'nonexistent.op', bindings: [] }] }; } });
  const goodRun = await runEval({ provider: good, cases, catalogs, baseline });
  assert.equal(goodRun.metrics.top1.rate, 1);
  assert.deepEqual(goodRun.comparison.regressions, []);
  assert.ok(goodRun.metrics.tokens.total > 0);
  assert.equal(goodRun.metrics.cost, 0, 'a local model has no per-token charge');
  const worseRun = await runEval({ provider: worse, cases, catalogs, baseline });
  assert.ok(worseRun.comparison.regressions.includes('top1'));
  const md = report.toMarkdown(worseRun);
  assert.match(md, /\(regressed\)/);
  assert.match(md, /Regressions:/);
  assert.match(md, /-\d+\.\d pts/);
});

test('the local provider validates what a model returns', async () => {
  const catalog = catalogs.shop;
  const v = local.validate({ refused: false, ranked: ['shop.items.list', 'made.up', 7], steps: [{ operationId: 'shop.items.list', bindings: [{ from: '1.id', to: 'x' }, { from: 1 }] }, { operationId: 'made.up' }] }, catalog);
  assert.deepEqual(v.ranked, ['shop.items.list']);
  assert.deepEqual(v.steps, [{ operationId: 'shop.items.list', bindings: [{ from: '1.id', to: 'x' }] }]);
  for (const junk of [null, 'text', [], 42, {}]) assert.equal(local.validate(junk, catalog).refused, true);
  assert.deepEqual(local.validate({ refused: true, steps: [{ operationId: 'shop.items.list' }], ranked: ['shop.items.list'] }, catalog).steps, []);
  const p = local.create({ model: 'm', chat: async () => { throw new Error('offline'); } });
  const r = await p.analyse({ question: 'q', catalog });
  assert.equal(r.refused, true);
  assert.equal(r.usage.calls, 1);
  assert.throws(() => createProvider('cloud'), /Unknown provider/);
});

test('the command line records a baseline, writes both reports and gates with --check', async () => {
  const dir = tmp();
  const file = path.join(dir, 'baseline.json');
  const out = path.join(dir, 'out');
  const log = console.log, err = console.error;
  console.log = () => {}; console.error = () => {};
  try {
    assert.equal(await main(['--out', out, '--baseline', file, '--check']), 1, '--check without a baseline fails');
    assert.equal(await main(['--out', out, '--baseline', file, '--update-baseline']), 0);
    const recorded = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(recorded.provider, 'stub');
    assert.deepEqual(Object.keys(recorded.values).sort(), ['bindingF1', 'planOrder', 'refusal', 'top1', 'top3']);
    assert.equal(await main(['--out', out, '--baseline', file, '--check']), 0);
    recorded.values.top1 = 1; recorded.values.planOrder = 1; recorded.maxDrop = 0;
    fs.writeFileSync(file, JSON.stringify(recorded));
    assert.equal(await main(['--out', out, '--baseline', file, '--check']), 1, 'a regression exits non-zero');
    assert.ok(fs.existsSync(path.join(out, 'report.json')) && fs.existsSync(path.join(out, 'report.md')));
    assert.equal(JSON.parse(fs.readFileSync(path.join(out, 'report.json'), 'utf8')).provider, 'stub');
  } finally { console.log = log; console.error = err; }
  assert.throws(() => parseArgs(['--nope']), /Unknown option/);
  assert.throws(() => parseArgs(['--out']), /needs a value/);
});
