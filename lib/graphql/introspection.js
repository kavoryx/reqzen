// Live schema import (step S31): the standard introspection query, and conversion of its result to the compact schema model
// used by the scan (types -> { kind, fields:[{ name, type, typeRef, list, nonNull, default?, args?, deprecated? }], values, members }).
// The query is only ever sent after the user asks for it (see lib/ipc/graphql.js).

const INTROSPECTION_QUERY = `query IntrospectionQuery {
  __schema {
    queryType { name }
    mutationType { name }
    subscriptionType { name }
    types {
      kind name description
      fields(includeDeprecated: true) {
        name description isDeprecated
        args { name description defaultValue type { ...TypeRef } }
        type { ...TypeRef }
      }
      inputFields { name description defaultValue type { ...TypeRef } }
      interfaces { name }
      enumValues(includeDeprecated: true) { name isDeprecated }
      possibleTypes { name }
    }
  }
}
fragment TypeRef on __Type {
  kind name
  ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name ofType { kind name } } } } } } }
}`;

const MAX_TYPES = 5000;
const KINDS = { OBJECT: 'object', INTERFACE: 'interface', UNION: 'union', ENUM: 'enum', INPUT_OBJECT: 'input', SCALAR: 'scalar' };
const BUILT_IN_SCALARS = new Set(['String', 'Int', 'Float', 'Boolean', 'ID']);

/** { kind, name, ofType } -> { type, typeRef, list, nonNull, itemNonNull } */
function readTypeRef(node) {
  let ref = '';
  let list = false;
  let nonNull = false;
  let itemNonNull = false;
  const parts = [];
  for (let cur = node, depth = 0; cur && depth < 12; cur = cur.ofType, depth += 1) parts.push(cur);
  // Build "[Item!]!" from the outside in.
  const walk = (index) => {
    const cur = parts[index];
    if (!cur) return 'Unknown';
    if (cur.kind === 'NON_NULL') return `${walk(index + 1)}!`;
    if (cur.kind === 'LIST') return `[${walk(index + 1)}]`;
    return cur.name || 'Unknown';
  };
  ref = walk(0);
  nonNull = ref.endsWith('!');
  list = ref.includes('[');
  itemNonNull = /!\]/.test(ref);
  const type = ref.replace(/[[\]!]/g, '');
  return { type, typeRef: ref, list, nonNull, itemNonNull };
}

function fieldOf(source) {
  const out = { name: String(source.name), ...readTypeRef(source.type) };
  delete out.itemNonNull;
  if (typeof source.defaultValue === 'string') out.default = source.defaultValue;
  if (source.isDeprecated) out.deprecated = true;
  if (Array.isArray(source.args) && source.args.length > 0) {
    out.args = source.args.map((arg) => {
      const a = { name: String(arg.name), ...readTypeRef(arg.type) };
      delete a.itemNonNull;
      if (typeof arg.defaultValue === 'string') a.default = arg.defaultValue;
      return a;
    });
  }
  return out;
}

/**
 * Converts an introspection response ({ data: { __schema } } or { __schema }) to { types, rootTypes, truncated }.
 * Throws an Error with a plain message when the input is not an introspection result.
 */
function fromIntrospection(input) {
  const payload = input && typeof input === 'object' ? input : null;
  const schema = payload && (payload.data && payload.data.__schema ? payload.data.__schema : payload.__schema);
  if (!schema || !Array.isArray(schema.types)) throw new Error('The response does not contain a GraphQL schema.');
  const types = {};
  let truncated = false;
  for (const raw of schema.types) {
    if (!raw || typeof raw.name !== 'string' || raw.name.startsWith('__')) continue;
    const kind = KINDS[raw.kind];
    if (!kind) continue;
    if (kind === 'scalar' && BUILT_IN_SCALARS.has(raw.name)) continue;
    if (Object.keys(types).length >= MAX_TYPES) { truncated = true; break; }
    const entry = { kind };
    if (raw.description) entry.description = String(raw.description).slice(0, 200);
    if (kind === 'object' || kind === 'interface') entry.fields = (raw.fields || []).map(fieldOf);
    if (kind === 'input') entry.fields = (raw.inputFields || []).map(fieldOf);
    if (kind === 'enum') entry.values = (raw.enumValues || []).map((v) => String(v.name));
    if (kind === 'union') entry.members = (raw.possibleTypes || []).map((t) => String(t.name));
    types[raw.name] = entry;
  }
  const root = (node, fallback) => (node && typeof node.name === 'string' ? node.name : fallback);
  return {
    types,
    rootTypes: { query: root(schema.queryType, ''), mutation: root(schema.mutationType, ''), subscription: root(schema.subscriptionType, '') },
    truncated,
  };
}

/**
 * Why an introspection request produced no schema, in words for the user, or '' when the response holds a schema.
 * `status` is the HTTP status; `body` the response text or object.
 */
function explainFailure(status, body) {
  let parsed = body;
  if (typeof body === 'string') { try { parsed = JSON.parse(body); } catch { parsed = null; } }
  if (parsed && parsed.data && parsed.data.__schema) return '';
  const messages = parsed && Array.isArray(parsed.errors) ? parsed.errors.map((e) => String((e && e.message) || e)) : [];
  const text = messages.join(' ');
  if (/introspection/i.test(text) || /GraphQL introspection is not allowed|disabled/i.test(text)) {
    return 'Introspection is disabled here; use scanned source or import SDL.';
  }
  if (status === 401 || status === 403) return `The server refused the request (HTTP ${status}). Check the access token and its permissions.`;
  if (typeof status === 'number' && status >= 400) return `The server answered HTTP ${status}${text ? `: ${text.slice(0, 200)}` : '.'}`;
  if (text) return `The server returned errors: ${text.slice(0, 200)}`;
  return 'The response does not contain a GraphQL schema.';
}

module.exports = { INTROSPECTION_QUERY, fromIntrospection, explainFailure, readTypeRef, MAX_TYPES };
