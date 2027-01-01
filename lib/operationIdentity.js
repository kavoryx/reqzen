// One identity for every operation, whatever its protocol: service + protocol + operation type + name.
//   REST:     type = HTTP method, name = path template with parameter names removed   (GET /items/{})
//   GraphQL:  type = query | mutation | subscription, name = the field name           (query items)
// Two GraphQL operations share the method and path (POST /graphql), so method + path alone cannot tell them apart.
// REST identities are unchanged from before, so every stored reference to a REST operation keeps working.

const GRAPHQL_TYPES = ['query', 'mutation', 'subscription'];

function normalizePath(value) {
  const path = String(value || '').trim();
  const noQuery = path.split(/[?#]/, 1)[0];
  const normalized = noQuery.replace(/\{[^/}]+\}/g, '{}').replace(/\/+/g, '/');
  return normalized.length > 1 ? normalized.replace(/\/$/, '') : normalized || '/';
}

const protocolOf = (operation) => (operation && operation.protocol === 'graphql' ? 'graphql' : 'rest');

function graphqlField(operation) {
  const block = operation && operation.graphql && typeof operation.graphql === 'object' ? operation.graphql : {};
  return String(block.field || operation.graphqlField || operation.field || '').trim();
}

function graphqlType(operation) {
  const type = String((operation && operation.operationType) || '').toLowerCase();
  return GRAPHQL_TYPES.includes(type) ? type : 'query';
}

/**
 * The identity of a catalog operation (or a saved library item) as an object. REST keeps the exact fields it always had:
 * serviceId, serviceName, method, path, version. GraphQL adds protocol, operationType and field.
 */
function identityOf(operation) {
  const base = {
    serviceId: String((operation && operation.serviceId) || ''),
    serviceName: String((operation && operation.serviceName) || ''),
    method: String((operation && operation.httpMethod) || '').toUpperCase(),
    path: normalizePath(operation && operation.pathTemplate),
    version: String((operation && operation.contractVersion) || ''),
  };
  if (protocolOf(operation) === 'graphql') {
    return { ...base, protocol: 'graphql', operationType: graphqlType(operation), field: graphqlField(operation) };
  }
  return base;
}

/** Stable string form of identityOf(). For REST it is byte-for-byte the key the app used before. */
const keyOf = (operation) => JSON.stringify(identityOf(operation));

/**
 * The compact, readable form used by new features (flows, workspace files, overrides, chat plans):
 *   ["shop-service","rest","GET","/items/{}"]  or  ["shop-service","graphql","query","items"]
 * `service` is the service id when known, else the service name.
 */
function identityKey({ serviceId, serviceName, protocol, operationType, name }) {
  const kind = protocol === 'graphql' ? 'graphql' : 'rest';
  const type = kind === 'graphql' ? String(operationType || '').toLowerCase() : String(operationType || '').toUpperCase();
  if (!type) throw new Error('An operation type is required (an HTTP method, or query/mutation/subscription).');
  if (!String(name || '').trim()) throw new Error('An operation name is required.');
  return JSON.stringify([String(serviceId || serviceName || ''), kind, type, kind === 'rest' ? normalizePath(name) : String(name).trim()]);
}

/** Splits a key made by identityKey() back into its parts. Throws on anything else. */
function parseIdentityKey(key) {
  let parts;
  try { parts = JSON.parse(String(key)); } catch { parts = null; }
  if (!Array.isArray(parts) || parts.length !== 4 || parts.some((p) => typeof p !== 'string') || !['rest', 'graphql'].includes(parts[1]) || !parts[2] || !parts[3]) {
    throw new Error('That is not a valid operation identity key.');
  }
  return { service: parts[0], protocol: parts[1], operationType: parts[2], name: parts[3] };
}

/** The identityKey() string for an operation or a saved item. */
function identityKeyOf(operation) {
  const protocol = protocolOf(operation);
  return identityKey({
    serviceId: operation && operation.serviceId,
    serviceName: operation && operation.serviceName,
    protocol,
    operationType: protocol === 'graphql' ? graphqlType(operation) : String((operation && operation.httpMethod) || ''),
    name: protocol === 'graphql' ? graphqlField(operation) : (operation && operation.pathTemplate),
  });
}

/**
 * The string the library uses to recognise a saved API across snapshots. REST keeps its old form
 * ("GET shop-service v1 /items/{id}"); GraphQL uses the field so two fields on one endpoint stay apart.
 */
function libraryKey(item) {
  if (protocolOf(item) === 'graphql') {
    return `GRAPHQL ${graphqlType(item)} ${item.serviceName} ${item.contractVersion || ''} ${graphqlField(item)}`;
  }
  return `${item.httpMethod} ${item.serviceName} ${item.contractVersion} ${item.pathTemplate}`;
}

/**
 * The key Recent APIs groups by: the workspace and the api id (lib/apiId.js). The api id tells two GraphQL fields on one
 * address apart, which method + path alone cannot.
 */
function recentKeyOf(workspaceId, operation) {
  return JSON.stringify([workspaceId || '', require('./apiId').apiIdOf(operation)]);
}

/** Converts an old-style key (the JSON from keyOf(), or a bare {method, path} pair) into the new identityKey() form. Returns null when it cannot. */
function legacyToIdentityKey(legacy, context = {}) {
  let value = legacy;
  if (typeof value === 'string') { try { value = JSON.parse(value); } catch { return null; } }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const method = String(value.method || value.httpMethod || '').toUpperCase();
  const path = value.path || value.pathTemplate;
  if (!method || !path) return null;
  return identityKey({ serviceId: value.serviceId || context.serviceId, serviceName: value.serviceName || context.serviceName, protocol: 'rest', operationType: method, name: path });
}

module.exports = { recentKeyOf, legacyToIdentityKey, normalizePath, protocolOf, identityOf, keyOf, identityKey, identityKeyOf, parseIdentityKey, libraryKey, graphqlField, graphqlType, GRAPHQL_TYPES };
