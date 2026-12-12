// Adapter from the app's catalog operations (what a scan stores) to the compact operations the chat modules work on (step S38).
//
//   toChatCatalog(operations, { schemas }) -> { operations: [chatOperation] }
//
// A chat operation is { operationId, protocol, method, path, summary, description, serviceId, serviceName, version, params, responseFields,
// returns, schemaComplete, deprecated, internal, operationType?, permissions? }. Hidden operations are left out; internal ones are kept
// and flagged so discovery can warn. `schemas` maps serviceId to the compact GraphQL schema a scan stores, which fills in the result
// fields of GraphQL operations so later steps can bind to them. Nothing here reads the network or changes its input.

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const str = (v, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');

function restParams(op) {
  if (Array.isArray(op.parameters)) return op.parameters;
  const definition = isObject(op.definition) ? op.definition : {};
  const detail = isObject(definition.operation) ? definition.operation : {};
  const all = [...arr(definition.pathParameters), ...arr(detail.parameters)];
  return all.filter((p, i) => isObject(p) && all.findIndex((o) => isObject(o) && o.name === p.name && o.in === p.in) === i);
}

function paramOf(p) {
  const schema = isObject(p.schema) ? p.schema : {};
  const out = { name: str(p.name, 200), in: str(p.in, 20) || 'query', required: p.required === true || p.in === 'path' };
  const type = str(p.type, 60) || str(schema.type, 60);
  if (type) out.type = type;
  const def = p.default !== undefined ? p.default : schema.default;
  if (def !== undefined && def !== null && typeof def !== 'object') out.default = def;
  if (Array.isArray(schema.enum)) out.enum = schema.enum.filter((x) => typeof x !== 'object').slice(0, 50);
  return out;
}

// Field names of the first successful JSON response in an OpenAPI-style definition, so a later step can bind to them.
// A list response gives the fields of its items. $refs into definition.components.schemas are followed a few levels.
function restResponseFields(op) {
  const definition = isObject(op.definition) ? op.definition : {};
  const detail = isObject(definition.operation) ? definition.operation : {};
  const responses = isObject(detail.responses) ? detail.responses : {};
  const key = Object.keys(responses).filter((k) => /^2\d\d$/.test(k)).sort()[0];
  const response = key ? responses[key] : null;
  const content = response && isObject(response.content) ? response.content : null;
  const media = content ? content['application/json'] || content[Object.keys(content).find((k) => /json/.test(k)) || ''] : null;
  const components = isObject(definition.components) && isObject(definition.components.schemas) ? definition.components.schemas : {};
  const resolve = (schema, depth = 0) => {
    if (!isObject(schema) || depth > 4) return {};
    if (typeof schema.$ref === 'string') return resolve(components[schema.$ref.split('/').pop()], depth + 1);
    return schema;
  };
  let schema = resolve(media && media.schema);
  let list = false;
  if (schema.type === 'array' || schema.items) { list = true; schema = resolve(schema.items); }
  const fields = isObject(schema.properties) ? Object.keys(schema.properties).slice(0, 40) : [];
  return { fields, list };
}

function graphqlResultFields(op, schema) {
  const ref = op.graphql && (op.graphql.returnTypeRef || op.graphql.returnType);
  const type = schema && isObject(schema.types) ? schema.types[ref] || schema.types[op.graphql && op.graphql.returnType] : null;
  const fields = type && Array.isArray(type.fields) ? type.fields.map((f) => f && f.name).filter(Boolean) : [];
  // A page wrapper is opened so a later step can bind to the items inside it.
  const paged = op.graphql && op.graphql.paged;
  if (paged && paged.contentField && type) {
    const content = Array.isArray(type.fields) ? type.fields.find((f) => f && f.name === paged.contentField) : null;
    const inner = content && schema.types[String(content.typeRef || content.type || '').replace(/[\[\]!]/g, '')];
    if (inner && Array.isArray(inner.fields)) return inner.fields.map((f) => f && f.name).filter(Boolean).slice(0, 40);
  }
  return fields.slice(0, 40);
}

function toChatOperation(op, schemas = {}) {
  const graphql = op.protocol === 'graphql';
  const base = {
    operationId: str(op.operationId, 300),
    protocol: graphql ? 'graphql' : 'rest',
    method: str(op.httpMethod, 10).toUpperCase() || 'GET',
    path: str(op.pathTemplate, 500),
    summary: str(op.summary, 300),
    description: str(op.description, 1000),
    serviceId: str(op.serviceId, 200),
    serviceName: str(op.serviceName, 200),
    version: str(op.contractVersion, 40),
    schemaComplete: op.schemaComplete !== false,
    deprecated: op.lifecycleStatus === 'DEPRECATED' || op.deprecated === true,
    internal: op.visibility === 'INTERNAL' || op.internal === true,
  };
  if (!graphql) {
    const response = restResponseFields(op);
    return { ...base, params: restParams(op).map(paramOf).filter((p) => p.name), responseFields: response.fields, returns: response.list ? 'list' : 'object' };
  }
  const g = isObject(op.graphql) ? op.graphql : {};
  const shape = isObject(g.returnTypeShape) ? g.returnTypeShape : {};
  return {
    ...base,
    operationType: op.operationType || 'query',
    params: arr(g.arguments).map((a) => ({ name: str(a.name, 200), in: 'argument', required: a.required === true, type: str(a.type, 60), ...(a.default != null ? { default: String(a.default).slice(0, 200) } : {}) })).filter((p) => p.name),
    responseFields: graphqlResultFields(op, schemas[op.serviceId]),
    returns: shape.list || g.paged ? 'list' : 'object',
    permissions: arr(g.permissions).map((p) => str(p, 100)),
  };
}

function toChatCatalog(operations, { schemas = {} } = {}) {
  const list = arr(operations)
    .filter((op) => isObject(op) && typeof op.operationId === 'string' && op.visibility !== 'HIDDEN' && op.hidden !== true)
    .map((op) => toChatOperation(op, schemas));
  return { operations: list };
}

module.exports = { toChatCatalog, toChatOperation };
