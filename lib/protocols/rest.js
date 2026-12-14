// The REST handler: the request the user built is sent as it is. The method decides the confirmation class.
const graphqlInvoke = require('../graphql/invoke');
const http = require('./http');

const handler = {
  id: 'rest',
  /** What the builder and history show for this operation, beyond the fields every protocol has. */
  describeOperation() { return {}; },
  /** Pure: no I/O, does not change its input. */
  buildRequest(_operation, inputs = {}) {
    return { method: String(inputs.method || 'GET').toUpperCase(), url: String(inputs.url || ''), headers: { ...(inputs.headers || {}) }, body: inputs.body === undefined ? null : inputs.body };
  },
  classify(request) { return http.classifyMethod(request && request.method); },
  /**
   * The method the saved confirmation settings are looked up with. It keeps the app's earlier rule exactly:
   * a body that is a GraphQL document is judged as GraphQL even when it is sent as a plain REST request.
   */
  confirmationMethod(operation, method, body) { return graphqlInvoke.confirmationMethod(operation, method, body); },
  execute: http.executeHttp,
  classifyResult(events, extra) { return http.classifyHttpResult('rest', events, extra); },
};

module.exports = handler;
