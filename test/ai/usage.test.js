'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const usage = require('../../lib/ai/usage');

const tmpFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-usage-')), 'ai-usage.json');
const DAY = 24 * 60 * 60 * 1000;
const T0 = new Date(2026, 5, 15, 12, 0, 0).getTime();

test('estimateTokens is about four characters per token', () => {
  assert.equal(usage.estimateTokens(''), 0);
  assert.equal(usage.estimateTokens('abcd'), 1);
  assert.equal(usage.estimateTokens('abcde'), 2);
  assert.equal(usage.estimateTokens(undefined), 0);
});

test('usage is counted per provider per day, and a new day starts at zero', () => {
  let now = T0;
  const meter = usage.createMeter({ file: tmpFile(), now: () => now });
  meter.record({ provider: 'local', model: 'llama3', promptTokens: 100, completionTokens: 50 });
  meter.record({ provider: 'local', model: 'llama3', promptTokens: 10, completionTokens: 5, reported: true });
  meter.record({ provider: 'openai', model: 'gpt', promptTokens: 20, completionTokens: 20 });
  const t = meter.today();
  assert.equal(t.tokens, 205);
  assert.equal(t.calls, 3);
  assert.equal(t.estimatedCalls, 2);
  assert.equal(t.providers.local.tokens, 165);
  assert.deepEqual(t.providers.local.models, undefined);
  now = T0 + DAY;
  assert.equal(meter.today().tokens, 0);
  now = T0;
  assert.equal(meter.today().tokens, 205);
});

test('cost is 0 for a local model and "Data unavailable" (null) without a configured price; nothing is guessed', () => {
  const meter = usage.createMeter({ file: tmpFile(), now: () => T0 });
  meter.record({ provider: 'local', promptTokens: 1000, completionTokens: 1000 });
  assert.equal(meter.today().cost, 0);
  meter.record({ provider: 'openai', promptTokens: 1000, completionTokens: 1000 });
  const t = meter.today();
  assert.equal(t.cost, null);
  assert.equal(t.costComplete, false);
  assert.equal(t.providers.openai.cost, null);
  const priced = usage.createMeter({ file: tmpFile(), now: () => T0, prices: { openai: { inputPer1k: 0.5, outputPer1k: 1.5 } } });
  priced.record({ provider: 'openai', promptTokens: 2000, completionTokens: 1000 });
  assert.equal(priced.today().cost, 2.5);
  assert.equal(usage.costOf('openai', 1, 1, { openai: { inputPer1k: -1, outputPer1k: 1 } }), null);
  assert.equal(usage.costOf('openai', 1, 1, { openai: { inputPer1k: 'x', outputPer1k: 1 } }), null);
});

test('the budget blocks a call that would exceed it, with a message that says what to do', () => {
  const meter = usage.createMeter({ file: tmpFile(), now: () => T0 });
  assert.deepEqual(meter.assertWithinBudget({ dailyTokens: 0, estimatedTokens: 1e9 }).limit, 0);
  meter.record({ provider: 'local', promptTokens: 900, completionTokens: 0 });
  assert.equal(meter.assertWithinBudget({ dailyTokens: 1000, estimatedTokens: 100 }).ok, true);
  assert.throws(() => meter.assertWithinBudget({ dailyTokens: 1000, estimatedTokens: 101 }), (e) => e instanceof usage.BudgetExceededError && e.code === 'E_AI_BUDGET' && /only 100 of today's 1,000-token AI budget are left.*Settings > AI/.test(e.message));
  meter.record({ provider: 'local', promptTokens: 100, completionTokens: 0 });
  assert.throws(() => meter.assertWithinBudget({ dailyTokens: 1000, estimatedTokens: 1 }), /budget of 1,000 tokens is used up \(1,000 used today\)/);
});

test('sanitizeBudget accepts only whole numbers from 0 to a billion', () => {
  for (const [input, out] of [[500, 500], ['500', 500], [0, 0], [-1, 0], [1.5, 0], ['abc', 0], [null, 0], [undefined, 0], [2e9, 0], ['', 0], [1e9, 1e9]]) assert.equal(usage.sanitizeBudget(input), out, String(input));
});

test('previewPlan shows tokens, cost, what is left, and whether the budget would block it', () => {
  const meter = usage.createMeter({ file: tmpFile(), now: () => T0 });
  meter.record({ provider: 'local', promptTokens: 800, completionTokens: 0 });
  const ok = meter.previewPlan({ provider: 'local', promptTokens: 100, completionTokens: 50, dailyTokens: 1000 });
  assert.equal(ok.blocked, false);
  assert.equal(ok.tokens, 150);
  assert.equal(ok.remaining, 200);
  assert.equal(ok.cost, 0);
  const blocked = meter.previewPlan({ provider: 'openai', promptTokens: 300, completionTokens: 0, dailyTokens: 1000 });
  assert.equal(blocked.blocked, true);
  assert.equal(blocked.cost, null);
  assert.match(blocked.costNote, /Data unavailable/);
  assert.match(blocked.message, /more than the 200 left/);
  assert.equal(meter.previewPlan({ provider: 'local', promptTokens: 5, dailyTokens: 0 }).remaining, null);
});

test('only counts are stored, and a file older than 31 days of entries is trimmed', () => {
  const file = tmpFile();
  let now = T0;
  const meter = usage.createMeter({ file, now: () => now });
  for (let i = 0; i < 40; i += 1) { now = T0 + i * DAY; meter.record({ provider: 'local', model: 'm', promptTokens: 1, completionTokens: 1 }); }
  const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(Object.keys(stored.days).length, usage.RETENTION_DAYS);
  const raw = fs.readFileSync(file, 'utf8');
  assert.equal(/prompt text|secret|Bearer/i.test(raw), false);
  assert.deepEqual(Object.keys(Object.values(stored.days)[0].local).sort(), ['calls', 'completionTokens', 'estimatedCalls', 'models', 'promptTokens']);
});

test('a damaged usage file starts over instead of failing', () => {
  const file = tmpFile();
  fs.writeFileSync(file, '{broken');
  const meter = usage.createMeter({ file, now: () => T0 });
  assert.equal(meter.today().tokens, 0);
  meter.record({ provider: 'local', promptTokens: 4, completionTokens: 4 });
  assert.equal(meter.today().tokens, 8);
  assert.equal(usage.createMeter({ now: () => T0 }).today().tokens, 0);
});

test('meteredChat checks the budget before the call and counts the call afterwards', async () => {
  const meter = usage.createMeter({ file: tmpFile(), now: () => T0 });
  let calls = 0;
  const chat = async () => { calls += 1; return { ok: true }; };
  const wrapped = usage.meteredChat(chat, { meter, provider: 'local', model: 'm', dailyTokens: () => 50 });
  assert.deepEqual(await wrapped('s'.repeat(40), 'u'.repeat(40)), { ok: true });
  assert.equal(calls, 1);
  assert.ok(meter.today().tokens >= 20);
  await assert.rejects(() => wrapped('s'.repeat(400), 'u'.repeat(400)), (e) => e.code === 'E_AI_BUDGET');
  assert.equal(calls, 1, 'a blocked call must not reach the model');
  const failing = usage.meteredChat(async () => { throw new Error('offline'); }, { meter, provider: 'local', dailyTokens: () => 0 });
  const before = meter.today().calls;
  await assert.rejects(() => failing('a', 'b'), /offline/);
  assert.equal(meter.today().calls, before, 'a failed call is not counted');
});
