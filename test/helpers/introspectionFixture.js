// Builds a standard introspection response from a compact schema, so tests and e2e specs can serve a "live" server
// that matches, or differs from, what was scanned.
const { buildScannedSchema } = require('../../lib/graphql/drift');

/** "[Item!]!" -> nested { kind, name, ofType } as a real server sends it. */
function typeNode(ref, kinds) {
  const text = String(ref);
  if (text.endsWith('!')) return { kind: 'NON_NULL', name: null, ofType: typeNode(text.slice(0, -1), kinds) };
  if (text.startsWith('[') && text.endsWith(']')) return { kind: 'LIST', name: null, ofType: typeNode(text.slice(1, -1), kinds) };
  return { kind: kinds[text] || 'SCALAR', name: text, ofType: null };
}

const KIND = { object: 'OBJECT', interface: 'INTERFACE', union: 'UNION', enum: 'ENUM', input: 'INPUT_OBJECT', scalar: 'SCALAR' };

/**
 * @param scanned     compact schema { types, rootTypes }
 * @param operations  catalog operations (their graphql info supplies the root fields)
 * @param mutate      optional (types) => void to change the "live" schema before it is serialised
 */
function makeIntrospection(scanned, operations, mutate) {
  const base = buildScannedSchema(scanned, operations);
  const types = JSON.parse(JSON.stringify(base.types));
  if (mutate) mutate(types);
  const kinds = { String: 'SCALAR', Int: 'SCALAR', Float: 'SCALAR', Boolean: 'SCALAR', ID: 'SCALAR', Long: 'SCALAR', DateTime: 'SCALAR' };
  for (const [name, def] of Object.entries(types)) kinds[name] = KIND[def.kind];
  const argOf = (a) => ({ name: a.name, description: null, type: typeNode(a.typeRef || a.type, kinds), defaultValue: a.default === undefined ? null : String(a.default) });
  const list = Object.entries(types).map(([name, def]) => ({
    kind: KIND[def.kind], name, description: def.description || null,
    fields: def.kind === 'object' || def.kind === 'interface'
      ? (def.fields || []).map((f) => ({ name: f.name, description: null, isDeprecated: Boolean(f.deprecated), deprecationReason: null, args: (f.args || []).map(argOf), type: typeNode(f.typeRef || f.type, kinds) }))
      : null,
    inputFields: def.kind === 'input' ? (def.fields || []).map(argOf) : null,
    interfaces: def.kind === 'object' ? [] : null,
    enumValues: def.kind === 'enum' ? (def.values || []).map((v) => ({ name: v, isDeprecated: false, deprecationReason: null })) : null,
    possibleTypes: def.kind === 'union' ? (def.members || []).map((m) => ({ kind: 'OBJECT', name: m })) : null,
  }));
  for (const scalar of ['String', 'Int', 'Boolean', 'ID', 'Long', 'DateTime']) list.push({ kind: 'SCALAR', name: scalar, description: null, fields: null, inputFields: null, interfaces: null, enumValues: null, possibleTypes: null });
  list.push({ kind: 'OBJECT', name: '__Schema', description: null, fields: [], inputFields: null, interfaces: [], enumValues: null, possibleTypes: null });
  const roots = base.rootTypes;
  return {
    data: {
      __schema: {
        queryType: types[roots.query] ? { name: roots.query } : null,
        mutationType: types[roots.mutation] ? { name: roots.mutation } : null,
        subscriptionType: types[roots.subscription] ? { name: roots.subscription } : null,
        types: list,
      },
    },
  };
}

module.exports = { makeIntrospection };
