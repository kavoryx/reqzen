// Merge of schema and code (step S24). The schema is the truth for arguments, types and descriptions; resolver code
// adds permissions, source location, Javadoc (when the schema has no description), visibility and deprecation.
// Disagreements are warnings, never failures.
//
//   mergeGraphql({ sdl, resolvers, rules }) -> { operations, warnings }
//     sdl:       result of mergeSdl() ({ types: Map, diagnostics })
//     resolvers: result of scanResolvers(), or null when the rule set has no resolver block
//     rules:     optional validated graphql rule set (root type names, description sources, internal markers)
const { compilePattern } = require('./rules');

const OPERATION_TYPES = ['query', 'mutation', 'subscription'];
const MAX_NESTED_NODES = 500;
const MAX_NESTED_DEPTH = 4;
const DEFAULT_ROOTS = { query: 'Query', mutation: 'Mutation', subscription: 'Subscription' };
const DEFAULT_DESCRIPTION_SOURCES = ['string', 'blockString', 'hashComment'];

function typeRefOf(node) {
  return { type: node.type, typeRef: node.typeRef, list: Boolean(node.list), nonNull: Boolean(node.nonNull) };
}

// Description precedence: explicit schema description, then resolver Javadoc, then a # comment (when the rules allow it).
function pickDescription(field, javadoc, allowed) {
  const explicit = field.descriptionSource === 'string' || field.descriptionSource === 'blockString';
  if (explicit && field.description) return { text: field.description, source: field.descriptionSource };
  if (javadoc) return { text: javadoc, source: 'javadoc' };
  if (field.descriptionSource === 'hashComment' && allowed.includes('hashComment') && field.description) return { text: field.description, source: 'hashComment' };
  return { text: '', source: '' };
}

function internalVisibility(field, markers) {
  for (const marker of markers) {
    let re;
    try { re = compilePattern(marker.commentPattern); } catch { continue; }
    if (field.comment && re.test(field.comment)) return marker.visibility;
  }
  return '';
}

function describeArgument(arg, types) {
  const target = types.get(arg.type);
  const kind = target ? target.kind : 'scalar';
  const out = {
    name: arg.name, type: arg.type, typeRef: arg.typeRef, list: arg.list, nonNull: arg.nonNull,
    // A non-null argument with a default value may be left out.
    required: arg.nonNull && arg.default === undefined,
    default: arg.default === undefined ? null : arg.default,
    description: arg.description || '',
    typeKind: kind,
  };
  if (kind === 'input') out.inputType = arg.type;
  if (kind === 'enum') out.enumValues = target.values.map((v) => v.name);
  return out;
}

// Walk the return type to find nested field fetchers that carry their own permissions.
function nestedPermissions(startType, fetchersByType, types) {
  const found = [];
  const seen = new Set();
  let nodes = 0;
  const visit = (typeName, prefix, depth) => {
    if (depth > MAX_NESTED_DEPTH || nodes >= MAX_NESTED_NODES || seen.has(typeName)) return;
    const def = types.get(typeName);
    if (!def || !def.fields) return;
    seen.add(typeName);
    nodes += 1;
    const fetchers = fetchersByType.get(typeName) || [];
    for (const field of def.fields) {
      const path = prefix ? `${prefix}.${field.name}` : field.name;
      const fetcher = fetchers.find((f) => f.field === field.name);
      if (fetcher && (fetcher.permissions.length > 0 || fetcher.dynamicPermission)) {
        found.push({ path, permissions: fetcher.permissions, dynamicPermission: fetcher.dynamicPermission, source: fetcher.source, batched: Boolean(fetcher.batched) });
      }
      visit(field.type, path, depth + 1);
    }
    seen.delete(typeName);
  };
  visit(startType, '', 0);
  return found;
}

function mergeGraphql(input) {
  const { sdl, resolvers, rules } = input && typeof input === 'object' ? input : {};
  const warnings = [];
  const operations = [];
  const types = sdl && sdl.types instanceof Map ? sdl.types : new Map();
  const schemaRules = (rules && rules.schema) || {};
  const roots = { ...DEFAULT_ROOTS, ...Object.fromEntries(Object.entries(schemaRules.rootTypes || {}).filter(([, v]) => v)) };
  const allowedDescriptions = Array.isArray(schemaRules.descriptionSources) && schemaRules.descriptionSources.length > 0 ? schemaRules.descriptionSources.flatMap((s) => (s === 'blockString' ? ['string', 'blockString'] : [s])) : DEFAULT_DESCRIPTION_SOURCES;
  const internalMarkers = schemaRules.internalMarkers || [];
  const hasResolvers = Boolean(resolvers);
  const warn = (code, message, extra = {}) => { warnings.push({ code, message, ...extra }); };

  for (const d of (sdl && sdl.diagnostics) || []) warn('sdl-diagnostic', d.message, { file: d.file, line: d.line });
  for (const d of (resolvers && resolvers.diagnostics) || []) warn('resolver-diagnostic', d.message, { file: d.file, line: d.line });

  // Resolver lookup by (type, field); the first one wins and repeats are reported.
  const resolverByKey = new Map();
  for (const r of (resolvers && resolvers.operations) || []) {
    const key = `${r.type}.${r.field}`;
    if (resolverByKey.has(key)) { warn('duplicate-resolver', `${r.type} field ${r.field} has more than one resolver; the first is used.`, { type: r.type, field: r.field, file: r.source.file, line: r.source.line }); continue; }
    resolverByKey.set(key, r);
  }
  // Field fetchers by schema type name (case-insensitive, constants give only a best-effort case).
  const typeNames = new Map([...types.keys()].map((k) => [k.toLowerCase(), k]));
  const fetchersByType = new Map();
  for (const f of (resolvers && resolvers.fieldFetchers) || []) {
    const typeName = typeNames.get(String(f.parentType).toLowerCase());
    const def = typeName ? types.get(typeName) : null;
    if (!def) { warn('fetcher-without-schema-type', `The field fetcher ${f.parentType}.${f.field} refers to a type that is not in the schema.`, { type: f.parentType, field: f.field, file: f.source.file, line: f.source.line }); continue; }
    if (def.fields && !def.fields.some((x) => x.name === f.field)) { warn('fetcher-without-schema-field', `The field fetcher ${typeName}.${f.field} has no matching schema field.`, { type: typeName, field: f.field, file: f.source.file, line: f.source.line }); continue; }
    if (!fetchersByType.has(typeName)) fetchersByType.set(typeName, []);
    fetchersByType.get(typeName).push(f);
  }

  const used = new Set();
  for (const opType of OPERATION_TYPES) {
    const root = types.get(roots[opType]);
    if (!root || !root.fields) continue;
    for (const field of root.fields) {
      const key = `${opType}.${field.name}`;
      const resolver = resolverByKey.get(key) || null;
      if (resolver) used.add(key);
      else if (hasResolvers) warn('schema-field-without-resolver', `Schema field ${roots[opType]}.${field.name} has no resolver: check inheritance or federation.`, { type: opType, field: field.name, file: field.file || root.file, line: field.line });
      const description = pickDescription(field, resolver ? resolver.javadoc : '', allowedDescriptions);
      const schemaVisibility = internalVisibility(field, internalMarkers);
      const codeVisibility = resolver ? resolver.visibility : '';
      const visibility = codeVisibility === 'HIDDEN' || schemaVisibility === 'HIDDEN' ? 'HIDDEN' : (codeVisibility || schemaVisibility);
      const args = field.args.map((a) => describeArgument(a, types));
      if (resolver) {
        for (const codeArg of resolver.args) {
          if (!field.args.some((a) => a.name === codeArg.name)) warn('resolver-argument-not-in-schema', `${roots[opType]}.${field.name}: the resolver reads the argument "${codeArg.name}", which the schema does not declare.`, { type: opType, field: field.name, file: resolver.source.file, line: resolver.source.line });
        }
      }
      operations.push({
        type: opType,
        field: field.name,
        operationId: key,
        description: description.text,
        descriptionSource: description.source,
        returnType: typeRefOf(field),
        arguments: args,
        permissions: resolver ? resolver.permissions : [],
        dynamicPermission: resolver ? resolver.dynamicPermission : false,
        permissionExpression: resolver ? resolver.permissionExpression : '',
        nestedFieldPermissions: nestedPermissions(field.type, fetchersByType, types),
        visibility,
        schemaVisibility,
        deprecated: field.deprecated || Boolean(resolver && resolver.deprecated),
        deprecationReason: field.deprecationReason || '',
        // Where the schema defines the field, and where the resolver code lives (when found).
        schemaSource: { file: field.file || root.file || '', line: field.line },
        source: resolver ? resolver.source : null,
        resolver: resolver ? { className: resolver.className, method: resolver.method, annotations: resolver.annotations, args: resolver.args.map((a) => ({ name: a.name, parameter: a.parameter, required: a.required })), confidence: resolver.confidence } : null,
        lints: [],
      });
    }
  }

  for (const [key, r] of resolverByKey) {
    if (used.has(key)) continue;
    warn('resolver-without-schema-field', `The resolver ${r.className}.${r.method} serves ${r.type} field ${r.field}, which is not in the schema.`, { type: r.type, field: r.field, file: r.source.file, line: r.source.line });
  }
  return { operations, warnings };
}

module.exports = { mergeGraphql };
