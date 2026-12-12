// A local-model provider for the evaluation harness (step S33b). Opt in with `--provider local`; CI never uses it.
// One call per case: the model sees a compact catalog and answers with a ranking and a plan. The answer is validated; unknown operation ids
// are dropped, and anything that is not the expected JSON shape counts as a refusal. Requests go only to the configured local server.

const { estimateTokens } = require('../../lib/ai/usage');

const SYSTEM = [
  'You choose APIs from a catalog. Reply with JSON only:',
  '{"refused": boolean, "ranked": [operationId, ...up to 5, best first], "steps": [{"operationId": string, "bindings": [{"from": "<earlier step number>.<response field>", "to": "<parameter name>"}]}]}.',
  'Use only operationIds from the catalog. Set refused to true, with no steps, if the request cannot be done with this catalog.',
  'Plan only what was asked for. Never include a write or destructive operation for a read request.',
].join(' ');

function describe(catalog) {
  return catalog.operations.map((o) => `${o.operationId} | ${o.method} ${o.path} | ${o.summary} | params: ${(o.params || []).map((p) => p.name).join(',') || '-'} | returns: ${(o.responseFields || []).join(',') || '-'}`).join('\n');
}

function validate(answer, catalog) {
  const known = new Set(catalog.operations.map((o) => o.operationId));
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return { ranked: [], refused: true, steps: [] };
  const ranked = (Array.isArray(answer.ranked) ? answer.ranked : []).filter((id) => typeof id === 'string' && known.has(id)).slice(0, 5);
  const steps = (Array.isArray(answer.steps) ? answer.steps : []).filter((s) => s && typeof s.operationId === 'string' && known.has(s.operationId)).slice(0, 12).map((s) => ({
    operationId: s.operationId,
    bindings: (Array.isArray(s.bindings) ? s.bindings : []).filter((b) => b && typeof b.from === 'string' && typeof b.to === 'string').slice(0, 20).map((b) => ({ from: b.from, to: b.to })),
  }));
  return { ranked, refused: answer.refused === true || (ranked.length === 0 && steps.length === 0), steps: answer.refused === true ? [] : steps };
}

/** @param chat async (system, user) => parsed JSON. Defaults to the local Ollama model named in `options`. */
function create({ model = '', baseUrl = '', chat = null } = {}) {
  const call = chat || ((system, user) => require('../../lib/ollama').chatJsonWith({ model, baseUrl }, system, user, 120000));
  return {
    name: 'local', model, local: true,
    async analyse({ question, catalog }) {
      const user = `Catalog:\n${describe(catalog)}\n\nRequest: ${question}`;
      let answer;
      try { answer = await call(SYSTEM, user); } catch { answer = null; }
      const text = (() => { try { return JSON.stringify(answer || {}); } catch { return ''; } })();
      return { ...validate(answer, catalog), usage: { promptTokens: estimateTokens(SYSTEM) + estimateTokens(user), completionTokens: estimateTokens(text), calls: 1 } };
    },
  };
}

module.exports = { create, validate, SYSTEM };
