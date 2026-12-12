// GraphQL project scan (step S26): schema files + resolver code + config -> catalog operations (doc 06 section 4).
//
//   scanGraphqlFiles({ files, rules, serviceName, serviceId }) -> { operations, report }
//     files: [{ path, text }]   all candidate files of one project (paths relative to the project, "/" separators)
//     rules: validated graphql rule set
//   graphqlFileMatcher(rules) -> (fileName) => boolean   which file names the folder walker should read
//
// A project with no schema file and no resolvers produces { operations: [], report: null }, so REST-only projects
// are unaffected.
const { stableId } = require('../openapi');
const { parseSdl, mergeSdl } = require('./sdl');
const { scanResolvers } = require('./resolvers');
const { mergeGraphql } = require('./merge');
const { lintOperations, attachLints } = require('./lints');
const { detectEndpoint } = require('./endpoint');
const { compilePattern } = require('./rules');

const SCALAR_TYPES = { String: 'string', ID: 'string', Int: 'integer', Float: 'number', Boolean: 'boolean' };

function globToRegExp(glob) {
  let re = '';
  for (let i = 0; i < glob.length; i += 1) {
    const c = glob[i];
    if (c === '*' && glob[i + 1] === '*') { re += '.*'; i += 1; if (glob[i + 1] === '/') i += 1; } else if (c === '*') re += '[^/]*';
    else re += c.replace(/[.+^${}()|[\]\\?]/g, '\\$&');
  }
  return new RegExp(`^${re}$`);
}

const extensionOf = (p) => { const dot = p.lastIndexOf('.'); return dot === -1 ? '' : p.slice(dot).toLowerCase(); };
const baseName = (p) => p.split('/').pop();

function graphqlFileMatcher(rules) {
  const schemaExts = new Set((rules.schema && rules.schema.fileExtensions) || []);
  const resolverExts = new Set((rules.resolvers && rules.resolvers.fileExtensions) || []);
  const configNames = ((rules.endpoint && rules.endpoint.propertyFiles) || []).map((f) => globToRegExp(f));
  return (name) => {
    const ext = extensionOf(name);
    return schemaExts.has(ext) || resolverExts.has(ext) || configNames.some((re) => re.test(name));
  };
}

function schemaTypeOf(arg) {
  return SCALAR_TYPES[arg.type] || (arg.typeKind === 'enum' ? 'string' : 'object');
}

function parameterOf(arg) {
  const base = { type: schemaTypeOf(arg) };
  if (arg.enumValues) base.enum = arg.enumValues;
  const schema = arg.list ? { type: 'array', items: base } : base;
  return { name: arg.name, in: 'variable', required: arg.required, description: arg.description || '', schema, ...(arg.default !== null ? { default: arg.default } : {}) };
}

// Page helper: page/size arguments plus a wrapper field that holds the rows (rule selection.autoUnwrap).
function pagedOf(op, types, autoUnwrap) {
  const names = op.arguments.map((a) => a.name);
  const pageArg = ['page', 'pageNumber', 'pageIndex', 'pageNo'].find((n) => names.includes(n)) || '';
  const sizeArg = ['size', 'pageSize', 'limit', 'perPage'].find((n) => names.includes(n)) || '';
  const target = types.get(op.returnType.type);
  const contentField = target && target.fields ? (autoUnwrap || ['content']).find((n) => target.fields.some((f) => f.name === n)) || '' : '';
  return (pageArg || sizeArg) && contentField ? { pageArg, sizeArg, contentField } : null;
}

// The part of the schema the builder needs (step S27): every type reachable from an operation's arguments or return type,
// without directives or descriptions longer than a sentence. Stored on the service in the snapshot.
const MAX_SCHEMA_TYPES = 800;
function compactSchema(types, operations, roots) {
  const out = {};
  const queue = [];
  const want = (name) => { if (name && !(name in out) && !queue.includes(name) && types.has(name)) queue.push(name); else if (name && !types.has(name) && !(name in out)) out[name] = { kind: 'scalar' }; };
  for (const op of operations) {
    want(op.graphql.returnType);
    for (const a of op.graphql.arguments) want(a.type);
  }
  let truncated = false;
  while (queue.length > 0) {
    if (Object.keys(out).length >= MAX_SCHEMA_TYPES) { truncated = true; break; }
    const name = queue.shift();
    const def = types.get(name);
    const entry = { kind: def.kind };
    if (def.description) entry.description = def.description.slice(0, 200);
    if (def.fields && def.fields.length > 0) {
      entry.fields = def.fields.map((f) => {
        want(f.type);
        const field = { name: f.name, type: f.type, typeRef: f.typeRef, list: f.list, nonNull: f.nonNull };
        if (f.default !== undefined) field.default = f.default;
        if (f.description) field.description = f.description.slice(0, 160);
        if (f.args && f.args.length > 0) field.args = f.args.map((a) => { want(a.type); return { name: a.name, type: a.type, typeRef: a.typeRef, list: a.list, nonNull: a.nonNull, ...(a.default !== undefined ? { default: a.default } : {}) }; });
        if (f.deprecated) field.deprecated = true;
        return field;
      });
    }
    if (def.values) entry.values = def.values.map((v) => v.name);
    if (def.members) { entry.members = def.members.slice(); def.members.forEach(want); }
    out[name] = entry;
  }
  return { types: out, rootTypes: roots, truncated };
}

function toCatalogOperation(op, { serviceId, serviceName, endpoint, rules, types, version }) {
  const operationType = op.type;
  const identity = `gql:${serviceName}:${operationType}:${op.field}`;
  const summary = (op.description ? op.description.replace(/\s+/g, ' ').split(/(?<=[.!?])\s/)[0] : '').slice(0, 160) || `${operationType[0].toUpperCase()}${operationType.slice(1)} ${op.field}`;
  const parameters = op.arguments.map(parameterOf);
  const language = op.source ? (op.source.file.endsWith('.kt') ? 'kotlin' : op.source.file.endsWith('.ts') ? 'typescript' : 'java') : 'graphql';
  const graphql = {
    field: op.field,
    operationKey: op.operationId,
    returnType: op.returnType.type,
    returnTypeRef: op.returnType.typeRef || op.returnType.type,
    returnTypeShape: { list: op.returnType.list, nonNull: op.returnType.nonNull },
    arguments: op.arguments.map((a) => ({ name: a.name, type: a.type, typeRef: a.typeRef, list: a.list, required: a.required, default: a.default, description: a.description, typeKind: a.typeKind, ...(a.inputType ? { inputType: a.inputType } : {}), ...(a.enumValues ? { enumValues: a.enumValues } : {}) })),
    permissions: op.permissions,
    dynamicPermission: op.dynamicPermission,
    nestedFieldPermissions: op.nestedFieldPermissions.map((n) => ({ path: n.path, permissions: n.permissions, dynamicPermission: n.dynamicPermission })),
    paged: pagedOf(op, types, rules.selection && rules.selection.autoUnwrap),
    visibility: op.visibility,
    descriptionSource: op.descriptionSource,
    deprecationReason: op.deprecationReason,
    source: op.source || (op.schemaSource ? { file: op.schemaSource.file, line: op.schemaSource.line } : null),
    schemaSource: op.schemaSource,
    endpointSource: endpoint.source,
    lints: op.lints.map((l) => ({ id: l.id, severity: l.severity, message: l.message })),
  };
  const operation = { operationId: op.operationId, summary, description: op.description, tags: [operationType], parameters, responses: { 200: { description: 'OK' } } };
  return {
    operationId: `${serviceId}.${op.operationId}`,
    revisionId: stableId(`gql-rev:${identity}`),
    serviceId,
    serviceName,
    protocol: 'graphql',
    operationType,
    contractVersion: version || '',
    httpMethod: 'POST',
    pathTemplate: endpoint.path,
    visibility: op.visibility === 'INTERNAL' ? 'INTERNAL' : op.visibility === 'HIDDEN' ? 'HIDDEN' : 'PUBLIC',
    lifecycleStatus: op.deprecated ? 'DEPRECATED' : 'ACTIVE',
    schemaComplete: true,
    summary,
    description: op.description,
    graphql,
    definition: {
      path: endpoint.path,
      method: 'POST',
      servers: [],
      operation,
      pathParameters: [],
      'x-apiexplorer': { origin: 'SOURCE_GRAPHQL', visibilitySource: op.visibility ? 'rule' : 'none', rules: rules.name, source: graphql.source ? graphql.source.file : '', framework: 'graphql', language, schemaComplete: true, unresolvedTypes: [] },
    },
  };
}

function scanGraphqlFiles(input) {
  const { files, rules, serviceName, serviceId } = input && typeof input === 'object' ? input : {};
  const empty = { operations: [], report: null };
  if (!rules || rules.kind !== 'graphql' || !Array.isArray(files)) return empty;
  const include = ((rules.schema && rules.schema.includePaths) || []).map(globToRegExp);
  let skipPath = null;
  try { skipPath = rules.schema && rules.schema.skipPathPattern ? compilePattern(rules.schema.skipPathPattern) : null; } catch { skipPath = null; }
  const schemaExts = new Set(rules.schema.fileExtensions);
  const clean = files.filter((f) => f && typeof f.path === 'string' && typeof f.text === 'string').map((f) => ({ path: f.path.replace(/\\/g, '/'), text: f.text })).filter((f) => !(skipPath && skipPath.test(f.path)));
  const schemaFiles = clean.filter((f) => schemaExts.has(extensionOf(f.path)) && (include.length === 0 || include.some((re) => re.test(f.path))));
  // A schema folder that the include list misses is still better than nothing: fall back to every schema file.
  const usedSchemaFiles = schemaFiles.length > 0 ? schemaFiles : clean.filter((f) => schemaExts.has(extensionOf(f.path)));
  const resolverResult = rules.resolvers ? scanResolvers(clean, rules.resolvers) : null;
  if (usedSchemaFiles.length === 0 && !(resolverResult && resolverResult.operations.length > 0)) return empty;

  const sdl = mergeSdl(usedSchemaFiles.map((f) => parseSdl(f.text, { file: f.path })));
  const merged = mergeGraphql({ sdl, resolvers: resolverResult, rules });
  const lints = lintOperations(merged.operations, { sdlDiagnostics: sdl.diagnostics, expectPermissions: Boolean(rules.resolvers && (rules.resolvers.permissions || []).length > 0) });
  attachLints(merged.operations, lints);
  const configNames = (rules.endpoint.propertyFiles || []).map(globToRegExp);
  const endpoint = detectEndpoint(clean.filter((f) => configNames.some((re) => re.test(baseName(f.path)))), rules.endpoint);
  const operations = merged.operations.map((op) => toCatalogOperation(op, { serviceId, serviceName, endpoint, rules, types: sdl.types }));
  const count = (type) => operations.filter((o) => o.operationType === type).length;
  const schema = compactSchema(sdl.types, operations, { query: (rules.schema.rootTypes || {}).query || 'Query', mutation: (rules.schema.rootTypes || {}).mutation || 'Mutation', subscription: (rules.schema.rootTypes || {}).subscription || 'Subscription' });
  const report = {
    kind: 'graphql',
    ruleSet: rules.name,
    schemaFiles: usedSchemaFiles.map((f) => f.path),
    resolverFiles: resolverResult ? [...new Set([...resolverResult.operations, ...resolverResult.fieldFetchers].map((r) => r.source.file))] : [],
    counts: { query: count('query'), mutation: count('mutation'), subscription: count('subscription') },
    endpoint: { path: endpoint.path, source: endpoint.source, contextPath: endpoint.contextPath, notes: endpoint.notes },
    warnings: merged.warnings,
    lints,
  };
  return { operations, report, schema };
}

module.exports = { scanGraphqlFiles, graphqlFileMatcher, globToRegExp };
