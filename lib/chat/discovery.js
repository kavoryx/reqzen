// Discovery for the chat agent (step S34, doc 07 section 6): scored, explainable candidates for what the user asked for.
//
//   discover({ query, entities, catalog, embeddings, rerank, options }) -> [{ operationId, score, parts, why, warnings }]
//
// The catalog is { operations: [{ operationId, method, path, summary, description, serviceId, version, params, responseFields, protocol, ... }] }.
// Only operations in the catalog can be returned. Lexical scoring is the app's existing API search; semantic uses cached embeddings; structural
// compares the verb, shape, named inputs and version; rerank asks the chat model to reorder the best few. A part that is unavailable (no
// embedding model, no chat model, or either one failing) is skipped and its weight shared among the others.

const searchModule = require('./searchModule');
const scoring = require('./scoring');
const binder = require('./binder');
const { embedAll } = require('./embeddingCache');
const { redactPrompt } = require('../redaction');

const POOL = 40;
const RERANK_TOP = 8;
const DEFAULT_LIMIT = 10;
const MAX_QUERY = 1000;
const SEMANTIC_EVIDENCE = 0.4;

/** A GraphQL field as a path of words, so the API search treats it like a resource: itemsByRegion becomes /items/region. */
function graphqlPath(field) {
  const parts = String(field).replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !['by', 'for', 'with', 'of', 'and', 'in', 'the'].includes(w));
  return `/${parts.join('/')}`;
}

/** The shape apiSearch wants. GraphQL operations score as a verb on their field: a query reads, a mutation writes. */
function toSearchCandidate(op) {
  const graphql = op.protocol === 'graphql';
  const argNames = (op.params || []).map((p) => p.name).join(' ');
  return {
    id: op.operationId,
    method: graphql ? (op.operationType === 'mutation' ? 'POST' : 'GET') : String(op.method || '').toUpperCase(),
    path: graphql ? graphqlPath(op.field || String(op.operationId).split('.').pop()) : String(op.path || ''),
    summary: op.summary || '',
    description: op.description || '',
    service: op.serviceName || op.serviceId || '',
    version: op.version || '',
    metadata: `${argNames} ${(op.responseFields || []).join(' ')}`.trim(),
  };
}

function lexicalParts(search, query, operations, options) {
  const { scoreApiSearch, searchPotential } = search;
  const potential = searchPotential(query);
  return operations.map((op) => {
    const raw = scoreApiSearch(query, toSearchCandidate(op), options);
    return { op, raw, value: potential > 0 ? scoring.clamp01(raw / potential) : 0 };
  });
}

/** For each resource (the path without its version), the highest version in the catalog and how many different versions there are. */
function versionsByResource(operations) {
  const map = new Map();
  for (const op of operations) {
    const v = scoring.versionOf(op);
    if (!v) continue;
    const key = scoring.resourceKey(op);
    const seen = map.get(key) || { highest: v, versions: new Set() };
    if (scoring.compareVersions(v, seen.highest) > 0) seen.highest = v;
    seen.versions.add(v);
    map.set(key, seen);
  }
  return new Map([...map].map(([k, x]) => [k, { highest: x.highest, count: x.versions.size }]));
}

/**
 * The same ranking with the details behind it: { candidates, weights, signals: { semantic, rerank }, notes[] }.
 * `previous` lists the operations already chosen earlier in the same chain, so "list their orders" can prefer the one an earlier response feeds.
 * `embeddings` is { embed(texts) -> vectors, model, cache }. `rerank` is async (query, topCandidates) -> operationIds in the model's order.
 */
async function discoverWithInfo({ query, entities = [], catalog, embeddings = null, rerank = null, options = {}, weights = scoring.DEFAULT_WEIGHTS, limit = DEFAULT_LIMIT, previous = [] } = {}) {
  const notes = [];
  const baseText = String(query === undefined || query === null ? '' : query).slice(0, MAX_QUERY).trim();
  const seen = new Set();
  const operations = (catalog && Array.isArray(catalog.operations) ? catalog.operations : []).filter((op) => {
    if (!op || typeof op.operationId !== 'string' || op.operationId === '' || seen.has(op.operationId)) return false;
    seen.add(op.operationId);
    return true;
  });
  const empty = { candidates: [], weights: scoring.redistribute(weights, {}), signals: { semantic: false, rerank: false }, notes };
  if (baseText === '' || operations.length === 0) return empty;

  const search = await searchModule.load();
  let text = baseText;
  let lexical = lexicalParts(search, text, operations, options);
  // "get the first one" says nothing about what it is. Read it as the thing the earlier step produced.
  const earlier = Array.isArray(previous) && previous.length > 0 ? previous[previous.length - 1] : null;
  if (earlier && lexical.every((l) => l.raw === 0) && /\b(?:it|one|them|that|this|its|their|first|last)\b/i.test(baseText)) {
    const resource = binder.resourceOf(earlier);
    if (resource) {
      text = `${baseText} ${resource}`;
      lexical = lexicalParts(search, text, operations, options);
      notes.push(`Read "${baseText}" as being about the ${resource} from the earlier step.`);
    }
  }
  const context = { query: text, entities: Array.isArray(entities) ? entities : [], versions: versionsByResource(operations), previous: Array.isArray(previous) ? previous : [] };
  const rows = lexical.map(({ op, raw, value }) => {
    const structural = scoring.structuralScore(op, context);
    return { op, raw, lexical: value, structural: structural.value, why: structural.why, semantic: null, rerank: null, prelim: (0.4 * value) + (0.2 * structural.value) };
  });
  // Structure alone (a verb that happens to fit) is not evidence that an API is about what was asked, so a candidate needs a keyword match
  // or, when embeddings are in use, a meaning match. This is checked again after the semantic scores are in.
  const pool = [...rows].sort((a, b) => b.prelim - a.prelim || a.op.operationId.localeCompare(b.op.operationId)).slice(0, POOL);

  let semanticOn = false;
  if (embeddings && typeof embeddings.embed === 'function') {
    try {
      const vectors = await embedAll({ embed: embeddings.embed, model: embeddings.model || '', query: text, operations: pool.map((r) => r.op), cache: embeddings.cache });
      for (const row of pool) {
        const v = vectors.byOperationId.get(row.op.operationId);
        if (v) row.semantic = scoring.normalizeSemantic(scoring.cosine(vectors.query, v));
      }
      semanticOn = pool.some((r) => r.semantic !== null);
    } catch (error) {
      notes.push(`Semantic matching was skipped: ${error instanceof Error ? error.message : 'the embedding model failed'}.`);
    }
  }
  if (!semanticOn) for (const row of pool) row.semantic = null;

  const supported = pool.filter((row) => row.lexical > 0 || (row.semantic !== null && row.semantic >= SEMANTIC_EVIDENCE));
  let ranked = supported.map((row) => ({ row, score: scoring.composite({ lexical: row.lexical, semantic: row.semantic, structural: row.structural, rerank: null }, weights) }))
    .sort((a, b) => b.score - a.score || a.row.op.operationId.localeCompare(b.row.op.operationId));

  let rerankOn = false;
  if (typeof rerank === 'function' && ranked.length > 1) {
    const top = ranked.slice(0, RERANK_TOP);
    try {
      const order = await rerank(text, top.map((r) => ({ operationId: r.row.op.operationId, method: r.row.op.method, path: r.row.op.path, summary: r.row.op.summary })));
      const offered = new Set(top.map((r) => r.row.op.operationId));
      const valid = [...new Set(Array.isArray(order) ? order.filter((id) => typeof id === 'string' && offered.has(id)) : [])];
      if (valid.length >= 2) {
        rerankOn = true;
        for (const r of top) r.row.rerank = scoring.rerankScore(valid.indexOf(r.row.op.operationId), valid.length);
        // An offered operation the model left out ranks last among the reranked ones, not out of the list.
        ranked = ranked.map((r) => ({ row: r.row, score: scoring.composite({ lexical: r.row.lexical, semantic: r.row.semantic, structural: r.row.structural, rerank: r.row.rerank === null ? (top.includes(r) ? 0 : null) : r.row.rerank }, weights) }))
          .sort((a, b) => b.score - a.score || a.row.op.operationId.localeCompare(b.row.op.operationId));
      } else notes.push('Reranking was skipped: the model did not return a usable order.');
    } catch (error) {
      notes.push(`Reranking was skipped: ${error instanceof Error ? error.message : 'the chat model failed'}.`);
    }
  }

  const candidates = ranked.filter((r) => r.score > 0).slice(0, Math.max(1, limit)).map(({ row, score }) => {
    const why = [...describeLexical(row, text), ...row.why];
    if (row.semantic !== null && row.semantic >= 0.5) why.push('similar meaning to the request');
    if (row.rerank !== null && row.rerank >= 0.75) why.push('ranked highly by the model');
    return {
      operationId: row.op.operationId,
      score,
      parts: { lexical: round(row.lexical), semantic: row.semantic === null ? null : round(row.semantic), structural: round(row.structural), rerank: row.rerank === null ? null : round(row.rerank) },
      why,
      warnings: scoring.warningsFor(row.op),
    };
  });
  return { candidates, weights: scoring.redistribute(weights, { semantic: semanticOn, rerank: rerankOn }), signals: { semantic: semanticOn, rerank: rerankOn }, notes };
}

const round = (n) => Math.round(n * 10000) / 10000;

function describeLexical(row, query) {
  if (row.lexical <= 0) return [];
  const why = [];
  const tokens = [...new Set((String(query).toLowerCase().match(/[a-z]{3,}/g) || []))];
  const path = String(row.op.path || row.op.field || '').toLowerCase();
  const hit = tokens.filter((t) => path.includes(t.replace(/s$/, '')) || path.includes(t));
  if (hit.length) why.push(`path contains ${hit.slice(0, 3).map((h) => `"${h}"`).join(', ')}`);
  else if (row.lexical > 0) why.push('keywords match the description');
  return why;
}

async function discover(args) { return (await discoverWithInfo(args)).candidates; }

/**
 * Builds a `rerank` function from a chat(system, user) -> parsed JSON function. The prompt carries only method, path and summary, passes through
 * the shared redaction, and the answer is used only for ids that were offered.
 */
function rerankWithChat(chat) {
  return async (query, offered) => {
    const list = offered.map((o) => `${o.operationId} | ${o.method} ${o.path} | ${o.summary || ''}`).join('\n');
    const system = 'You reorder API candidates by how well they answer the request. Reply as JSON {"ranked": [operationId, ...]} using only the ids given, best first. Do not add anything else.';
    const prompt = redactPrompt({ system, user: `Request: ${query}\n\nCandidates:\n${list}` });
    const answer = await chat(prompt.system, prompt.user);
    return answer && typeof answer === 'object' && Array.isArray(answer.ranked) ? answer.ranked : [];
  };
}

module.exports = { graphqlPath, toSearchCandidate, discover, discoverWithInfo, rerankWithChat, POOL, RERANK_TOP, DEFAULT_LIMIT };
