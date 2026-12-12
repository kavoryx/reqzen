// The chat agent's real discovery and planning code as an evaluation provider (steps S34 and S35), without a model: keyword and structural
// scoring only, which is what the agent falls back to when no embedding or chat model is available. Deterministic, so CI can gate on it.
// Each goal is discovered on its own; the chat planner (lib/chat/planner.js) then orders the steps by what feeds what and proposes bindings.

const { discoverWithInfo } = require('../../lib/chat/discovery');
const { decide } = require('../../lib/chat/scoring');
const { splitGoals, extractEntities } = require('../../lib/chat/understander');
const { plan } = require('../../lib/chat/planner');

const NO_USAGE = { promptTokens: 0, completionTokens: 0, calls: 0 };

async function analyse({ question, catalog }) {
  const goals = splitGoals(question);
  if (goals.length === 0) return { ranked: [], refused: true, steps: [], usage: NO_USAGE };
  const byId = new Map(catalog.operations.map((o) => [o.operationId, o]));
  const chosen = [];
  let firstRanking = [];
  for (let i = 0; i < goals.length; i += 1) {
    const entities = extractEntities(goals[i].text);
    const { candidates } = await discoverWithInfo({ query: goals[i].text, entities, catalog, limit: 5, previous: chosen });
    if (i === 0) firstRanking = candidates;
    const decision = decide(candidates);
    if (decision.action === 'clarify' && (candidates.length === 0 || i === 0)) {
      return { ranked: firstRanking.map((c) => c.operationId), refused: true, steps: [], usage: NO_USAGE };
    }
    chosen.push(byId.get(candidates[0].operationId));
  }
  const ranked = firstRanking.map((c) => c.operationId);
  const planned = plan({ steps: chosen.map((o) => ({ operationId: o.operationId })), catalog, environmentId: 'eval', confirm: 'all' });
  if (!planned.ok) return { ranked, refused: false, steps: chosen.map((o) => ({ operationId: o.operationId, bindings: [] })), usage: NO_USAGE };
  const position = new Map(planned.steps.map((st, i) => [st.id, i + 1]));
  const steps = planned.steps.map((st) => ({
    operationId: st.operationId,
    bindings: Object.entries(st.inputs).filter(([, input]) => input.source === 'binding')
      .map(([name, input]) => ({ from: `${position.get(input.from.stepId)}.${input.from.field}`, to: name })),
  }));
  return { ranked, refused: false, steps, usage: NO_USAGE };
}

module.exports = { name: 'discovery', model: '', local: true, analyse };
