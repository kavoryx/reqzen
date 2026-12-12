// Candidate scoring for the chat agent (step S34, doc 07 section 6). Pure functions: no model, no network, no clock.
//
//   score = 0.40 lexical + 0.25 semantic + 0.20 structural + 0.15 rerank        (every part is 0 to 1; weights are configurable)
//
// A part that cannot be computed (no embedding model, no chat model for reranking) is left out and its weight is shared among the others
// in proportion, so the total stays 1. Every candidate carries `why` (what matched) and `warnings` (things to know before choosing it).
// The structural signals and their sub-weights are assumptions to tune on the golden set, not measured values.

const binder = require('./binder');

const DEFAULT_WEIGHTS = Object.freeze({ lexical: 0.40, semantic: 0.25, structural: 0.20, rerank: 0.15 });
const DEFAULT_THRESHOLDS = Object.freeze({ preselect: 0.85, margin: 0.15, clarifyBelow: 0.50 });
const STRUCTURAL_WEIGHTS = Object.freeze({ verb: 0.28, shape: 0.18, entity: 0.22, version: 0.08, coverage: 0.12, chain: 0.12 });
const SEMANTIC_FLOOR = 0.2;
const SEMANTIC_CEIL = 0.8;

const clamp01 = (n) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
const round4 = (n) => Math.round(n * 10000) / 10000;

/** Shares the weight of any part that is not available among the others. `available` is { semantic, rerank } (lexical and structural always are). */
function redistribute(weights = DEFAULT_WEIGHTS, available = {}) {
  const active = { lexical: true, structural: true, semantic: available.semantic === true, rerank: available.rerank === true };
  const total = Object.keys(DEFAULT_WEIGHTS).reduce((sum, key) => sum + (active[key] ? Math.max(0, Number(weights[key]) || 0) : 0), 0);
  const out = {};
  for (const key of Object.keys(DEFAULT_WEIGHTS)) out[key] = active[key] && total > 0 ? round4((Math.max(0, Number(weights[key]) || 0)) / total) : 0;
  return out;
}

/** Cosine similarity of two equal-length vectors, or 0 when either is empty, mismatched or all zeros. */
function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length === 0 || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i += 1) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na === 0 || nb === 0 ? 0 : dot / (Math.sqrt(na) * Math.sqrt(nb));
}

/** Maps a cosine similarity to 0..1. Related texts rarely score below 0.2 or above 0.8, so that range is stretched to the full scale. */
function normalizeSemantic(similarity) {
  return round4(clamp01((similarity - SEMANTIC_FLOOR) / (SEMANTIC_CEIL - SEMANTIC_FLOOR)));
}

const READ_VERBS = ['list', 'get', 'find', 'show', 'fetch', 'read', 'retrieve', 'search', 'query', 'view', 'which', 'status', 'details'];
const WRITE_VERBS = { create: ['POST'], add: ['POST'], new: ['POST'], make: ['POST'], send: ['POST'], pay: ['POST'], update: ['PUT', 'PATCH'], change: ['PUT', 'PATCH'], edit: ['PUT', 'PATCH'], set: ['PUT', 'PATCH'], delete: ['DELETE'], remove: ['DELETE'], cancel: ['POST', 'DELETE'], refund: ['POST'], void: ['POST'] };
const words = (text) => String(text || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9]+/g) || [];

function verbIntent(query) {
  const tokens = words(query);
  const write = tokens.find((t) => WRITE_VERBS[t]);
  if (write) return { kind: 'write', verb: write, methods: WRITE_VERBS[write] };
  const read = tokens.find((t) => READ_VERBS.includes(t));
  return read ? { kind: 'read', verb: read, methods: ['GET'] } : { kind: 'none', verb: '', methods: [] };
}

function effectiveMethod(op) {
  if (op.protocol === 'graphql') return op.operationType === 'mutation' ? 'POST' : 'GET';
  return String(op.method || '').toUpperCase();
}

const isWrite = (op) => !['GET', 'HEAD', 'OPTIONS'].includes(effectiveMethod(op));
const endsWithParameter = (path) => /\{[^}]+\}\/?$/.test(String(path || ''));
const versionOf = (op) => {
  const fromPath = String(op.path || '').match(/(?:^|\/)v(\d+(?:\.\d+)*)(?=\/|$)/i);
  const explicit = String(op.version || '').trim().match(/^v?(\d+(?:\.\d+)*)$/i);
  return (explicit && explicit[1]) || (fromPath && fromPath[1]) || '';
};
const compareVersions = (a, b) => {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) { const d = (pa[i] || 0) - (pb[i] || 0); if (d !== 0) return d; }
  return 0;
};
const resourceKey = (op) => `${effectiveMethod(op)} ${String(op.path || '').replace(/(^|\/)v\d+(?:\.\d+)*(?=\/|$)/gi, '$1').toLowerCase()}`;

/**
 * Structural fit of an operation to what was asked, 0..1, with reasons. `context` holds what the whole candidate pool looks like:
 *   { query, entities, versions: Map(resourceKey -> { highest, count }), previous?: [operations already chosen earlier in the chain] }
 * Each signal is neutral (half credit, or full for coverage) when the query gives no evidence either way, so silence never counts against an API.
 */
function structuralScore(op, context) {
  const why = [];
  const intent = verbIntent(context.query);
  const method = effectiveMethod(op);
  const named = namedEntities(context.entities);
  let verb = 0.5;
  if (intent.kind !== 'none') {
    verb = intent.methods.includes(method) ? 1 : 0;
    if (verb === 1) why.push(op.protocol === 'graphql' ? `${op.operationType === 'mutation' ? 'mutation' : 'query'} matches "${intent.verb}"` : `${method} matches "${intent.verb}"`);
  }
  const wantsCollection = /\b(?:all|list|every|collection|which)\b/i.test(context.query) || /\b(?:find|show)\s+\w+s\b/i.test(context.query);
  const wantsOne = /\b(?:one|single|specific|by id|details?|status)\b/i.test(context.query) || /\{[^}]+\}/.test(context.query) || /\b\d+\b/.test(context.query) || context.entities.some((e) => e.kind === 'id' || e.kind === 'uuid');
  let shape = 0.5;
  if (method === 'GET' && op.protocol !== 'graphql') {
    const single = endsWithParameter(op.path);
    if (wantsOne && !wantsCollection) { shape = single ? 1 : 0.2; if (single) why.push('single item by id'); }
    else if (wantsCollection && !wantsOne) { shape = single ? 0.2 : 1; if (!single) why.push('list of items'); }
  }
  let entity = 0.5;
  const accepted = new Set([...(op.params || []).map((p) => String(p.name).toLowerCase()), ...(op.responseFields || []).map((f) => String(f).toLowerCase())]);
  if (named.length > 0) {
    const hits = named.filter((n) => accepted.has(n.toLowerCase()));
    entity = hits.length / named.length;
    if (hits.length) why.push(`accepts ${hits.join(', ')}`);
  }
  let version = 0.5;
  const mine = versionOf(op);
  const asked = String(context.query).match(/\bv(\d+(?:\.\d+)*)\b/i);
  if (asked) { version = mine === asked[1] ? 1 : 0; if (version === 1) why.push(`version v${mine}`); }
  else if (mine) {
    const seen = context.versions.get(resourceKey(op)) || { highest: mine, count: 1 };
    version = compareVersions(mine, seen.highest) >= 0 ? 1 : 0.3;
    if (version === 1 && seen.count > 1) why.push(`highest version v${mine}`);
  }
  const required = (op.params || []).filter((p) => p.required);
  let coverage = 1;
  if (required.length > 0) {
    const provided = new Set([...named.map((n) => n.toLowerCase()), ...(context.entities.some((e) => e.kind === 'id' || e.kind === 'uuid') ? ['id'] : [])]);
    const fromEarlier = (p) => (Array.isArray(context.previous) ? context.previous : []).some((prev) => (prev.responseFields || []).some((f) => binder.nameScore(p.name, typeof f === 'string' ? f : f && f.name, prev).score >= 0.7));
    const covered = required.filter((p) => provided.has(String(p.name).toLowerCase()) || (provided.has('id') && /id$/i.test(p.name)) || fromEarlier(p)).length;
    coverage = covered / required.length;
    if (covered > 0) why.push(`covers ${covered}/${required.length} required inputs`);
  }
  // Later in a chain: an operation whose required inputs an earlier step can fill fits what the user said ("then list their orders").
  let chain = 0.5;
  const previous = Array.isArray(context.previous) ? context.previous : [];
  if (previous.length > 0 && required.length > 0) {
    const fed = required.filter((p) => previous.some((prev) => (prev.responseFields || []).some((f) => binder.nameScore(p.name, typeof f === 'string' ? f : f && f.name, prev).score >= 0.7)));
    chain = fed.length / required.length;
    if (fed.length > 0) why.push(`takes ${fed.map((p) => p.name).join(', ')} from the earlier step`);
  }
  const w = STRUCTURAL_WEIGHTS;
  const value = (w.verb * verb) + (w.shape * shape) + (w.entity * entity) + (w.version * version) + (w.coverage * coverage) + (w.chain * chain);
  return { value: round4(clamp01(value)), why };
}

function namedEntities(entities) {
  const names = [];
  for (const e of entities || []) {
    if (e && e.kind === 'pair' && typeof e.name === 'string') names.push(e.name);
    if (e && e.kind === 'json' && e.value && typeof e.value === 'object' && !Array.isArray(e.value)) names.push(...Object.keys(e.value));
  }
  return [...new Set(names)];
}

/** What to know before choosing this operation. */
function warningsFor(op) {
  const out = [];
  if (op.deprecated === true || String(op.lifecycleStatus || '').toUpperCase() === 'DEPRECATED') out.push('deprecated');
  if (op.incompleteContract === true) out.push('incomplete contract');
  if (Array.isArray(op.permissions) && op.permissions.length) out.push(`needs permission ${op.permissions.join(', ')}`);
  if (isWrite(op)) out.push(op.protocol === 'graphql' ? 'changes data (mutation)' : `changes data (${effectiveMethod(op)})`);
  return out;
}

/** Combines the parts with the weights that apply. A part that is null is treated as unavailable. */
function composite(parts, weights) {
  const available = { semantic: parts.semantic !== null && parts.semantic !== undefined, rerank: parts.rerank !== null && parts.rerank !== undefined };
  const w = redistribute(weights, available);
  const score = (w.lexical * clamp01(parts.lexical)) + (w.structural * clamp01(parts.structural))
    + (available.semantic ? w.semantic * clamp01(parts.semantic) : 0) + (available.rerank ? w.rerank * clamp01(parts.rerank) : 0);
  return round4(clamp01(score));
}

/** 1 for the model's first choice, falling to 1/n for the last of n, and 0 for an operation it did not list. */
function rerankScore(position, count) {
  if (!Number.isInteger(position) || position < 0 || count <= 0 || position >= count) return 0;
  return round4((count - position) / count);
}

/**
 * What to do with a ranked list: preselect the top one, let the user choose, or ask a clarifying question.
 * Preselect needs high confidence AND a clear lead; below the clarify threshold the agent should ask, not guess.
 */
function decide(candidates, thresholds = DEFAULT_THRESHOLDS) {
  const t = { ...DEFAULT_THRESHOLDS, ...thresholds };
  if (!Array.isArray(candidates) || candidates.length === 0) return { action: 'clarify', reason: 'Nothing in the catalog matched.', top: null, margin: 0 };
  const top = candidates[0];
  const second = candidates[1] ? candidates[1].score : 0;
  const margin = round4(top.score - second);
  if (top.score < t.clarifyBelow) return { action: 'clarify', reason: `The best match scores ${Math.round(top.score * 100)}%, below ${Math.round(t.clarifyBelow * 100)}%.`, top, margin };
  if (top.score >= t.preselect && margin >= t.margin) return { action: 'preselect', reason: `Top match ${Math.round(top.score * 100)}% with a ${Math.round(margin * 100)}-point lead.`, top, margin };
  return { action: 'choose', reason: 'Several APIs are plausible.', top, margin };
}

module.exports = {
  DEFAULT_WEIGHTS, DEFAULT_THRESHOLDS, STRUCTURAL_WEIGHTS, SEMANTIC_FLOOR, SEMANTIC_CEIL,
  redistribute, cosine, normalizeSemantic, verbIntent, structuralScore, warningsFor, composite, rerankScore, decide,
  versionOf, resourceKey, compareVersions, effectiveMethod, namedEntities, clamp01,
};
