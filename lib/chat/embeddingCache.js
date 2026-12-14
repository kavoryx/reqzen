// Embedding cache for chat discovery (step S34). Vectors are keyed by a hash of the model and the operation's text, so a changed operation,
// or a different embedding model, never reuses a stale vector. The text is catalog metadata only (method, path, summary, parameter names),
// passed through the shared redactor, and is never stored: only the hash and the numbers are.

const crypto = require('node:crypto');
const storage = require('../storage');
const { redact } = require('../aiRedaction');

const MAX_ENTRIES = 5000;
const MAX_TEXT = 1000;
const BATCH = 32;

/** The text an operation is embedded as. */
function operationText(op) {
  const inputs = (op.params || []).map((p) => p.name).join(', ');
  const returns = (op.responseFields || []).join(', ');
  const kind = op.protocol === 'graphql' ? `GraphQL ${op.operationType || 'query'}` : String(op.method || '').toUpperCase();
  const text = [`${kind} ${op.path || ''}`, op.summary, op.description, inputs && `inputs: ${inputs}`, returns && `returns: ${returns}`]
    .filter((x) => typeof x === 'string' && x.trim() !== '').join('. ');
  return redact(text).slice(0, MAX_TEXT);
}

const keyFor = (model, text) => crypto.createHash('sha256').update(`${model}\u0000${text}`).digest('hex');
const round5 = (v) => Math.round(v * 1e5) / 1e5;

function createEmbeddingCache({ file = '', max = MAX_ENTRIES } = {}) {
  const entries = new Map();
  let dirty = false;
  if (file) {
    try {
      const data = storage.readJson(file);
      if (data && typeof data === 'object' && data.vectors && typeof data.vectors === 'object') {
        for (const [k, v] of Object.entries(data.vectors)) if (/^[a-f0-9]{64}$/.test(k) && Array.isArray(v) && v.every((n) => typeof n === 'number')) entries.set(k, v);
      }
    } catch { /* start empty */ }
  }
  return {
    get: (key) => entries.get(key),
    set(key, vector) {
      if (!Array.isArray(vector) || vector.length === 0 || !vector.every(Number.isFinite)) return;
      entries.delete(key);
      entries.set(key, vector.map(round5));
      while (entries.size > max) entries.delete(entries.keys().next().value);
      dirty = true;
    },
    get size() { return entries.size; },
    save() {
      if (!file || !dirty) return;
      try { storage.writeJson(file, { version: 1, vectors: Object.fromEntries(entries) }, { backups: false, pretty: false }); dirty = false; } catch (error) { console.error('Could not save embeddings:', error); }
    },
  };
}

/**
 * Embeds the query and any operations not cached yet, and returns { query, byOperationId } vectors.
 * `embed(texts)` must return one vector per text. Throws if the model fails, so the caller can fall back to keyword search.
 */
async function embedAll({ embed, model = '', query, operations, cache }) {
  const texts = operations.map(operationText);
  const keys = texts.map((t) => keyFor(model, t));
  const missing = [];
  keys.forEach((k, i) => { if (!cache.get(k)) missing.push(i); });
  const [queryVector] = await requestEmbeddings(embed, [redact(String(query)).slice(0, MAX_TEXT)]);
  for (let start = 0; start < missing.length; start += BATCH) {
    const slice = missing.slice(start, start + BATCH);
    const vectors = await requestEmbeddings(embed, slice.map((i) => texts[i]));
    slice.forEach((i, n) => cache.set(keys[i], vectors[n]));
  }
  cache.save();
  const byOperationId = new Map();
  operations.forEach((op, i) => { const v = cache.get(keys[i]); if (v) byOperationId.set(op.operationId, v); });
  return { query: queryVector, byOperationId };
}

async function requestEmbeddings(embed, texts) {
  const vectors = await embed(texts);
  if (!Array.isArray(vectors) || vectors.length !== texts.length || !vectors.every((v) => Array.isArray(v) && v.length > 0)) throw new Error('The embedding model returned an unexpected answer.');
  return vectors;
}

module.exports = { MAX_ENTRIES, operationText, keyFor, createEmbeddingCache, embedAll };
