// A starting message for the request editor: every field with an empty value, so the user sees what can be filled in.
const NUMERIC = new Set(['double', 'float', 'int32', 'uint32', 'sint32', 'fixed32', 'sfixed32']);
const BIG = new Set(['int64', 'uint64', 'sint64', 'fixed64', 'sfixed64']);
const MAX_DEPTH = 3;

function valueFor(schema, field, depth) {
  if (field.kind === 'scalar') {
    if (NUMERIC.has(field.type)) return 0;
    if (BIG.has(field.type)) return '0';
    if (field.type === 'bool') return false;
    return '';
  }
  if (field.kind === 'enum') { const first = Object.keys(schema.enums[field.type].values)[0]; return first || 0; }
  return templateFor(schema, field.type, depth + 1);
}

function templateFor(schema, typeName, depth = 0) {
  const message = schema.messages[typeName];
  if (!message || depth > MAX_DEPTH) return {};
  const out = {};
  for (const field of message.fields) {
    // Only one member of a oneof may be set, so none is filled in.
    if (field.oneof) continue;
    const key = field.name.replace(/_([a-z0-9])/g, (_m, c) => c.toUpperCase());
    out[key] = field.kind === 'map' ? {} : field.repeated ? [] : valueFor(schema, field, depth);
  }
  return out;
}

module.exports = { templateFor };
