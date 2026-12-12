// The GraphQL handler: one JSON POST. A mutation is a write; a query or subscription is a read.
const graphqlInvoke = require('../graphql/invoke');
const http = require('./http');

function queryOf(body) {
  const fromDefinition = graphqlInvoke.graphqlQueryOf(body);
  if (fromDefinition !== null) return fromDefinition;
  if (typeof body !== 'string') return null;
  try { const parsed = JSON.parse(body); return parsed && typeof parsed.query === 'string' ? parsed.query : null; } catch { return null; }
}

const handler = {
  id: 'graphql',
  describeOperation(operation, body) {
    return {
      protocol: 'graphql',
      operationType: graphqlInvoke.effectiveOperationType(operation, body),
      graphqlField: operation && operation.graphql && operation.graphql.field,
    };
  },
  /** Pure. A ready-made body is used as it is; otherwise the document, variables and operation name become the JSON body. */
  buildRequest(_operation, inputs = {}) {
    const headers = { 'Content-Type': 'application/json', ...(inputs.headers || {}) };
    let body = inputs.body;
    if (typeof body !== 'string') {
      const payload = { query: String(inputs.query || '') };
      if (inputs.variables !== undefined && inputs.variables !== null) payload.variables = inputs.variables;
      if (inputs.operationName) payload.operationName = String(inputs.operationName);
      body = JSON.stringify(payload);
    }
    return { method: 'POST', url: String(inputs.url || ''), headers, body };
  },
  /**
   * Judged from the document that will be sent, not from the HTTP method, which is always POST.
   * The body may be the builder's definition ({ mode: 'graphql', query }) or the JSON text built from it.
   */
  classify(request) {
    const query = queryOf(request && request.body);
    if (query === null) return 'write'; // cannot be inspected, so it counts as a write
    return graphqlInvoke.documentOperationType(query) === 'mutation' ? 'write' : 'read';
  },
  confirmationMethod(operation, method, body) { return graphqlInvoke.confirmationMethod(operation, method, body); },
  execute: http.executeHttp,
  classifyResult(events, extra) { return http.classifyHttpResult('graphql', events, extra); },
};

module.exports = handler;
