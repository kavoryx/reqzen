// Schema drift (step S31): what changed between two compact schemas, and whether clients built on the old one would break.
//
//   compareSchemas(base, other, { onlyBaseTypes }) -> { findings, summary }
//   buildScannedSchema(scannedSchema, operations)  adds the root fields of the scanned operations to the scanned schema
//   driftAgainstLive(...)                          the whole report used by the app
//
// Severity: 'breaking' (a client written for `base` can fail against `other`), 'non-breaking', 'info'.
// Direction: `base` is what the client knows (scanned source or the last fetch); `other` is the server today.

const ROLES = ['query', 'mutation', 'subscription'];

/** "[Item!]!" -> { base:'Item', slots:[true,true] } where slots go outside-in: the list itself is non-null, then its items. */
function parseRef(ref) {
  const text = String(ref || '');
  const base = text.replace(/[[\]!]/g, '');
  const slots = [];
  let rest = text;
  for (;;) {
    const nonNull = rest.endsWith('!');
    const core = nonNull ? rest.slice(0, -1) : rest;
    if (core.startsWith('[') && core.endsWith(']')) { slots.push(nonNull); rest = core.slice(1, -1); continue; }
    slots.push(nonNull);
    break;
  }
  return { base, slots };
}

/**
 * Compares two type references. `position` is 'output' (field results) or 'input' (arguments and input fields).
 * Returns null when equal, else { severity, reason }.
 */
function compareRefs(from, to, position) {
  if (from === to) return null;
  const a = parseRef(from);
  const b = parseRef(to);
  if (a.base !== b.base) return { severity: 'breaking', reason: `type changed from ${from} to ${to}` };
  if (a.slots.length !== b.slots.length) return { severity: 'breaking', reason: `list shape changed from ${from} to ${to}` };
  let breaking = false;
  for (let i = 0; i < a.slots.length; i += 1) {
    if (a.slots[i] === b.slots[i]) continue;
    // Output: a result that used to be non-null may now be null (breaking). Input: a value that used to be optional may now be required (breaking).
    if (position === 'output') breaking = breaking || (a.slots[i] && !b.slots[i]);
    else breaking = breaking || (!a.slots[i] && b.slots[i]);
  }
  return { severity: breaking ? 'breaking' : 'non-breaking', reason: `${position === 'output' ? 'nullability' : 'requirement'} changed from ${from} to ${to}` };
}

const byName = (items) => new Map((items || []).map((item) => [item.name, item]));
const isRequired = (arg) => Boolean(arg.nonNull) && arg.default === undefined;

function compareArguments(typeName, field, a, b, push) {
  const before = byName(a.args);
  const after = byName(b.args);
  for (const [name, arg] of before) {
    const path = `${typeName}.${field}(${name})`;
    const next = after.get(name);
    if (!next) { push('breaking', 'arg-removed', path, `Argument ${name} was removed from ${typeName}.${field}.`); continue; }
    const change = compareRefs(arg.typeRef || arg.type, next.typeRef || next.type, 'input');
    if (change) push(change.severity, 'arg-type-changed', path, `Argument ${name} of ${typeName}.${field}: ${change.reason}.`, arg.typeRef, next.typeRef);
    if (String(arg.default ?? '') !== String(next.default ?? '') && arg.default !== next.default) {
      push('non-breaking', 'arg-default-changed', path, `The default of ${name} on ${typeName}.${field} changed from ${arg.default ?? '(none)'} to ${next.default ?? '(none)'}.`, arg.default, next.default);
    }
  }
  for (const [name, arg] of after) {
    if (before.has(name)) continue;
    const path = `${typeName}.${field}(${name})`;
    if (isRequired(arg)) push('breaking', 'arg-required-added', path, `Argument ${name} (${arg.typeRef}) is now required on ${typeName}.${field}.`);
    else push('non-breaking', 'arg-added', path, `Argument ${name} was added to ${typeName}.${field}.`);
  }
}

function compareObjectFields(typeName, a, b, input, push) {
  const before = byName(a.fields);
  const after = byName(b.fields);
  for (const [name, field] of before) {
    const path = `${typeName}.${name}`;
    const next = after.get(name);
    if (!next) { push('breaking', 'field-removed', path, `${input ? 'Input field' : 'Field'} ${path} was removed.`); continue; }
    const change = compareRefs(field.typeRef || field.type, next.typeRef || next.type, input ? 'input' : 'output');
    if (change) push(change.severity, 'field-type-changed', path, `${path}: ${change.reason}.`, field.typeRef, next.typeRef);
    if (input && String(field.default ?? '') !== String(next.default ?? '')) push('non-breaking', 'arg-default-changed', path, `The default of ${path} changed from ${field.default ?? '(none)'} to ${next.default ?? '(none)'}.`, field.default, next.default);
    if (!field.deprecated && next.deprecated) push('info', 'deprecated', path, `${path} is now deprecated.`);
    if (field.deprecated && !next.deprecated) push('info', 'undeprecated', path, `${path} is no longer deprecated.`);
    if (!input) compareArguments(typeName, name, field, next, push);
  }
  for (const [name, field] of after) {
    if (before.has(name)) continue;
    const path = `${typeName}.${name}`;
    if (input && isRequired(field)) push('breaking', 'arg-required-added', path, `Input field ${path} (${field.typeRef}) is now required.`);
    else push('non-breaking', 'field-added', path, `${input ? 'Input field' : 'Field'} ${path} was added.`);
  }
}

function compareTypes(name, a, b, push) {
  if (a.kind !== b.kind) { push('breaking', 'kind-changed', name, `${name} changed from ${a.kind} to ${b.kind}.`, a.kind, b.kind); return; }
  if (a.kind === 'object' || a.kind === 'interface') compareObjectFields(name, a, b, false, push);
  else if (a.kind === 'input') compareObjectFields(name, a, b, true, push);
  else if (a.kind === 'enum') {
    const before = new Set(a.values || []);
    const after = new Set(b.values || []);
    for (const v of before) if (!after.has(v)) push('breaking', 'enum-value-removed', `${name}.${v}`, `Enum value ${name}.${v} was removed.`);
    for (const v of after) if (!before.has(v)) push('non-breaking', 'enum-value-added', `${name}.${v}`, `Enum value ${name}.${v} was added. Clients that handle every value explicitly may need an update.`);
  } else if (a.kind === 'union') {
    const before = new Set(a.members || []);
    const after = new Set(b.members || []);
    for (const m of before) if (!after.has(m)) push('breaking', 'union-member-removed', `${name}.${m}`, `${m} is no longer a member of union ${name}.`);
    for (const m of after) if (!before.has(m)) push('non-breaking', 'union-member-added', `${name}.${m}`, `${m} was added to union ${name}.`);
  }
}

const BUILT_IN_SCALARS = new Set(['String', 'Int', 'Float', 'Boolean', 'ID']);
const SEVERITY_ORDER = { breaking: 0, 'non-breaking': 1, info: 2 };

/**
 * `base` and `other` are { types: { name: def } }. With onlyBaseTypes, types that exist only in `other` are counted, not listed
 * (the scanned schema holds only the types reachable from scanned operations, so every other live type would look "added").
 */
function compareSchemas(base, other, { onlyBaseTypes = false } = {}) {
  const findings = [];
  const push = (severity, kind, path, message, from, to) => findings.push({ severity, kind, path, message, ...(from !== undefined ? { from } : {}), ...(to !== undefined ? { to } : {}) });
  const withoutBuiltIns = (types) => Object.fromEntries(Object.entries(types || {}).filter(([name, def]) => !(def.kind === 'scalar' && BUILT_IN_SCALARS.has(name))));
  const a = withoutBuiltIns(base && base.types);
  const b = withoutBuiltIns(other && other.types);
  let otherOnly = 0;
  for (const name of Object.keys(a)) {
    if (!(name in b)) { push('breaking', 'type-removed', name, `Type ${name} no longer exists.`); continue; }
    compareTypes(name, a[name], b[name], push);
  }
  for (const name of Object.keys(b)) {
    if (name in a) continue;
    otherOnly += 1;
    if (!onlyBaseTypes) push('non-breaking', 'type-added', name, `Type ${name} was added.`);
  }
  findings.sort((x, y) => SEVERITY_ORDER[x.severity] - SEVERITY_ORDER[y.severity] || x.path.localeCompare(y.path) || x.kind.localeCompare(y.kind));
  const count = (severity) => findings.filter((f) => f.severity === severity).length;
  return { findings, summary: { breaking: count('breaking'), nonBreaking: count('non-breaking'), info: count('info'), otherOnlyTypes: otherOnly } };
}

/**
 * The scanned schema plus a type for each root (Query, Mutation, Subscription) holding the scanned operations, so top-level fields
 * can be compared. `operations` are the catalog operations' graphql info with their operationType.
 */
function buildScannedSchema(scanned, operations) {
  const types = { ...((scanned && scanned.types) || {}) };
  const rootTypes = (scanned && scanned.rootTypes) || { query: 'Query', mutation: 'Mutation', subscription: 'Subscription' };
  for (const role of ROLES) {
    const ops = (operations || []).filter((op) => op && op.operationType === role && op.graphql && op.graphql.field);
    if (ops.length === 0) continue;
    const name = rootTypes[role] || `${role[0].toUpperCase()}${role.slice(1)}`;
    types[name] = {
      kind: 'object',
      fields: ops.map((op) => {
        const g = op.graphql;
        const ref = g.returnTypeRef || `${g.returnTypeShape && g.returnTypeShape.list ? '[' : ''}${g.returnType}${g.returnTypeShape && g.returnTypeShape.list ? ']' : ''}${g.returnTypeShape && g.returnTypeShape.nonNull ? '!' : ''}`;
        return {
          name: g.field, type: g.returnType, typeRef: ref,
          args: (g.arguments || []).map((arg) => ({ name: arg.name, type: arg.type, typeRef: arg.typeRef || arg.type, ...(arg.default !== null && arg.default !== undefined ? { default: String(arg.default) } : {}) })),
        };
      }),
    };
  }
  return { types, rootTypes };
}

/** Renames the live root types to the names the scanned schema uses, so Query compares with Query even if a server calls it RootQuery. */
function alignRoots(live, scannedRoots) {
  const types = { ...live.types };
  for (const role of ROLES) {
    const from = live.rootTypes && live.rootTypes[role];
    const to = scannedRoots && scannedRoots[role];
    if (from && to && from !== to && types[from]) { types[to] = types[from]; delete types[from]; }
  }
  return { ...live, types };
}

/**
 * The report shown after a fetch: scanned source against the live server, and (when there is one) the last fetch against this one.
 *   scanned   compact schema of the service (may be null), operations   its scanned catalog operations
 *   live      from fromIntrospection(), previous   the stored result of the last fetch for this service and environment, or null
 */
function driftAgainstLive({ scanned, operations, live, previous }) {
  const base = buildScannedSchema(scanned, operations);
  const hasScan = Object.keys(base.types).length > 0;
  const aligned = alignRoots(live, base.rootTypes);
  return {
    scanned: hasScan ? compareSchemas(base, aligned, { onlyBaseTypes: true }) : null,
    previous: previous ? compareSchemas(alignRoots(previous, live.rootTypes), live, { onlyBaseTypes: false }) : null,
  };
}

module.exports = { compareSchemas, compareRefs, parseRef, buildScannedSchema, alignRoots, driftAgainstLive };
