// Guard (SEC-A10): every prompt builder and every provider client must go through lib/redaction.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const redaction = require('../lib/redaction');
const aiRedaction = require('../lib/aiRedaction');
const assist = require('../lib/assist');
const agents = require('../lib/agents');
const docAgent = require('../lib/docAgent');

const SECRET = 'fake-guard-secret-value-77';
const op = { operationId: 'o1', httpMethod: 'GET', pathTemplate: '/items', summary: `uses ${SECRET}`, serviceName: 'svc', contractVersion: 'v1', parameters: [], description: `token=${SECRET}` };

const builders = {
  'assist.rankPrompt': () => assist.rankPrompt(`find ${SECRET}`, [{ id: 'o1', method: 'GET', path: '/items', summary: SECRET, description: SECRET, metadata: SECRET }], `hint ${SECRET}`),
  'assist.planPrompt': () => assist.planPrompt(`call with ${SECRET}`, op),
  'agents.supervisorPrompt': () => agents.supervisorPrompt(`question ${SECRET}`),
  'docAgent.describePrompt': () => docAgent.describePrompt(op, `instructions ${SECRET}`),
  'docAgent.overviewPrompt': () => docAgent.overviewPrompt(`svc ${SECRET}`, [op], `instructions ${SECRET}`),
};

for (const [name, build] of Object.entries(builders)) {
  test(`${name} redacts and calls redactForModel`, () => {
    aiRedaction.registerSecret(SECRET, 1);
    const original = redaction.redactForModel;
    let calls = 0;
    redaction.redactForModel = (...args) => { calls += 1; return original(...args); };
    try {
      const prompt = build();
      assert.ok(calls > 0, 'redactForModel was not used');
      assert.ok(!JSON.stringify(prompt).includes(SECRET), 'secret reached the prompt');
    } finally { redaction.redactForModel = original; }
  });
}

test('every exported *Prompt builder in lib/ is covered by this guard', () => {
  const covered = new Set(Object.keys(builders).map((n) => n.split('.')[1]));
  covered.add('redactPrompt'); // the redaction helper itself
  covered.add('externalPrompts'); // static instructions for external tools; carries no user data
  for (const file of fs.readdirSync(path.join(__dirname, '../lib')).filter((f) => f.endsWith('.js'))) {
    const mod = require(`../lib/${file}`);
    for (const key of Object.keys(mod)) {
      if (/Prompts?$/.test(key) && typeof mod[key] === 'function') assert.ok(covered.has(key), `${file} exports ${key}, which is not in the guard`);
    }
  }
});

test('every provider client redacts through redactForModel and none use the old function', () => {
  for (const file of ['openaiCompatible.js', 'ollama.js', 'claudeApi.js']) {
    const source = fs.readFileSync(path.join(__dirname, '../lib', file), 'utf8');
    assert.match(source, /redaction\.redactForModel\(/, `${file} must call redactForModel`);
    assert.doesNotMatch(source, /aiRedaction\.redact\(/, `${file} still uses the old redaction`);
  }
});
