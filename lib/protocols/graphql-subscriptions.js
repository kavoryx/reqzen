// The GraphQL subscription handler (step S64): a subscription document sent over a WebSocket or an event stream.
// It only ever receives. Anything that is not purely a subscription document counts as a write, so a mutation can never ride on this path unconfirmed.
const stream = require('./stream');
const graphqlInvoke = require('../graphql/invoke');

/** True only when every top-level operation in the document is a subscription. */
function isSubscriptionDocument(query) {
  const types = graphqlInvoke.documentOperationTypes(query);
  return Array.isArray(types) && types.length > 0 && types.every((type) => type === 'subscription');
}

const handler = {
  id: 'subscription',
  describeOperation() { return { protocol: 'graphql', operationType: 'subscription' }; },
  /** Pure. */
  buildRequest(_operation, inputs = {}) {
    return {
      protocol: 'subscription', kind: 'connect', method: 'GET', transport: inputs.transport === 'sse' ? 'sse' : 'websocket',
      url: String(inputs.url || ''), headers: { ...(inputs.headers || {}) }, query: String(inputs.query || ''),
      variables: inputs.variables && typeof inputs.variables === 'object' && !Array.isArray(inputs.variables) ? inputs.variables : {}, operationName: inputs.operationName ? String(inputs.operationName) : '',
      connectionParams: inputs.connectionParams && typeof inputs.connectionParams === 'object' && !Array.isArray(inputs.connectionParams) ? inputs.connectionParams : {},
    };
  },
  classify(request) { return isSubscriptionDocument(request && request.query) ? 'read' : 'write'; },
  confirmationMethod(_operation, _method, body) { return isSubscriptionDocument(body && body.query) ? 'GET' : 'POST'; },
  execute: stream.executeStream,
  classifyResult: stream.classifyStreamResult,
};

module.exports = handler;
module.exports.isSubscriptionDocument = isSubscriptionDocument;
