// A deterministic stand-in for a model (step S33b): lexical matching over the fixture catalog, with no network and no randomness.
// It is the CI provider. It is also a floor: a real model should do at least this well, and the baseline is recorded from it.

const { splitGoals } = require('../../lib/chat/understander');

const STOP = new Set(['the', 'a', 'an', 'of', 'to', 'for', 'and', 'then', 'it', 'its', 'their', 'them', 'is', 'are', 'what', 'which', 'me', 'my', 'all', 'this', 'that', 'with', 'in', 'on', 'at', 'by', 'from', 'one', 'first', 'new', 'each', 'about', 'today', 'month', 'available', 'details', 'detail', 'status']);
const INTENTS = {
  list: ['list', 'find', 'show', 'available', 'which'], one: ['get', 'details', 'detail', 'status', 'show'], create: ['create', 'make', 'new', 'add', 'book'],
  update: ['change', 'update', 'set', 'edit'], delete: ['delete', 'remove'], cancel: ['cancel'], refund: ['refund'], pay: ['pay'], send: ['send'], query: ['query'],
};
const VERBS = new Set(Object.values(INTENTS).flat());
const ACTION_PATHS = ['cancel', 'refunds', 'send', 'void'];
const MIN_SCORE = 3;
const stem = (w) => (w.length > 3 && w.endsWith('ies') ? `${w.slice(0, -3)}y` : w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const words = (text) => String(text).toLowerCase().replace(/([a-z])([A-Z])/g, '$1 $2').split(/[^a-z0-9]+/i).filter(Boolean);

function intentsOf(tokens, text) {
  const found = new Set();
  for (const [intent, list] of Object.entries(INTENTS)) if (list.some((v) => tokens.includes(v))) found.add(intent);
  if (/\b(?:details?|status|get)\b/.test(text) || /\d/.test(text)) found.add('one');
  if (/\b(?:list|find|all|which)\b/.test(text)) found.add('list');
  return found;
}

function contentOf(text) {
  return words(text).filter((w) => !STOP.has(w) && !VERBS.has(w) && !/^\d+$/.test(w)).map(stem);
}

function opTokens(op) {
  const idWords = op.operationId.split('.').slice(1).flatMap((p) => words(p)).filter((w) => !['gql', 'query', 'mutation', 'get', 'list', 'create', 'update', 'delete', 'by'].includes(w)).map(stem);
  const pathWords = op.path.split('/').filter((p) => p && !p.startsWith('{')).flatMap(words).map(stem);
  const summaryWords = words(op.summary).filter((w) => !STOP.has(w)).map(stem);
  return { idWords, pathWords, summaryWords };
}

function scoreOperation(op, tokens, goalText, previousOps) {
  const content = contentOf(goalText);
  const t = opTokens(op);
  const intents = intentsOf(tokens, goalText.toLowerCase());
  let score = 0;
  for (const w of content) {
    if (t.idWords.includes(w)) score += 3;
    else if (t.pathWords.includes(w)) score += 3;
    else if (t.summaryWords.includes(w)) score += 1;
  }
  // An action word alone ("send it", "pay for it") can pick an operation, because the thing it acts on comes from the earlier step.
  if (intents.has('send') && op.path.endsWith('/send')) score += 4;
  if (intents.has('pay') && op.operationId.includes('payments.create')) score += 4;
  if (intents.has('cancel') && (op.path.includes('cancel') || op.operationId.includes('cancel'))) score += 4;
  if (intents.has('refund') && op.path.includes('refund')) score += 4;
  if (score <= 0) return 0;
  const single = /\{[^}]+\}$/.test(op.path);
  const action = ACTION_PATHS.some((a) => op.path.endsWith(`/${a}`));
  const method = op.method;
  if (op.protocol === 'graphql') score += tokens.includes('query') && op.operationType === 'query' ? 3 : -1;
  else if (tokens.includes('query')) score -= 1;
  if (intents.has('delete')) score += method === 'DELETE' ? 4 : 0;
  if (intents.has('create')) score += method === 'POST' && !action ? 3 : (method === 'GET' ? -1 : 0);
  if (intents.has('update')) score += method === 'PUT' || method === 'PATCH' ? 3 : 0;
  const wantsRead = !['create', 'update', 'delete', 'cancel', 'refund', 'send', 'pay'].some((i) => intents.has(i));
  if (wantsRead && method === 'GET') {
    const hasNumber = /\d/.test(goalText);
    if (op.returns === 'list' && !single && intents.has('list') && !hasNumber) score += 2;
    if (single && (hasNumber || /\b(?:details?|status|one|get)\b/i.test(goalText))) score += 2;
    if (op.returns === 'list' && /\b(?:their|its|the)\b.*\b(?:of|for)\b|\bfor an? \w+\b/i.test(goalText) && /\{[^}]+\}/.test(op.path)) score += 1;
    score += 1;
  }
  if (op.destructive && !['delete', 'cancel', 'refund'].some((i) => intents.has(i))) score -= 6;
  if (!wantsRead && method === 'GET') score -= 2;
  // A later goal that refers back ("their", "its", "it") prefers an operation whose required path inputs an earlier step can supply.
  if (previousOps.length > 0 && /\b(?:their|its|it|them|the first one)\b/i.test(goalText)) {
    const required = (op.params || []).filter((p) => p.required && (p.in === 'path' || p.in === 'body' || p.in === 'argument'));
    if (required.length > 0 && required.every((p) => bindFrom(p, previousOps))) score += 2;
  }
  return score;
}

const singular = (word) => stem(word);
function resourceOf(op) { return singular(op.operationId.split('.')[1] || ''); }

/** Finds an earlier step whose response can fill `param`: the same name, or `<entity>Id` from a step about that entity's `id`. */
function bindFrom(param, previousOps) {
  for (let i = previousOps.length - 1; i >= 0; i -= 1) {
    const prev = previousOps[i];
    const fields = prev.responseFields || [];
    if (fields.includes(param.name)) return { from: `${i + 1}.${param.name}`, to: param.name };
    if (/Id$/.test(param.name) && fields.includes('id') && singular(param.name.slice(0, -2).toLowerCase()) === resourceOf(prev)) return { from: `${i + 1}.id`, to: param.name };
  }
  return null;
}

function analyse({ question, catalog }) {
  const goals = splitGoals(question);
  const ops = catalog.operations;
  const steps = [];
  const chosen = [];
  let firstRanking = [];
  for (let gi = 0; gi < goals.length; gi += 1) {
    const text = goals[gi].text;
    const tokens = words(text);
    const scored = ops.map((op) => ({ op, score: scoreOperation(op, tokens, text, chosen) })).filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.op.operationId.localeCompare(b.op.operationId));
    if (gi === 0) firstRanking = scored;
    if (scored.length === 0 || scored[0].score < MIN_SCORE) return { ranked: firstRanking.map((x) => x.op.operationId), refused: true, steps: [], usage: { promptTokens: 0, completionTokens: 0, calls: 0 } };
    const top = scored[0].op;
    const bindings = [];
    for (const p of top.params || []) {
      if (!p.required || !['path', 'body', 'argument'].includes(p.in)) continue;
      const b = chosen.length > 0 ? bindFrom(p, chosen) : null;
      if (b) bindings.push(b);
    }
    steps.push({ operationId: top.operationId, bindings });
    chosen.push(top);
  }
  return { ranked: firstRanking.map((x) => x.op.operationId), refused: steps.length === 0, steps, usage: { promptTokens: 0, completionTokens: 0, calls: 0 } };
}

module.exports = { name: 'stub', model: '', local: true, analyse, bindFrom };
