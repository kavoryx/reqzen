// Protocol handlers. Every protocol is one object with the same shape (docs 14 §2); the send path asks for one by operation.
const rest = require('./rest');
const graphql = require('./graphql');
const websocket = require('./websocket');
const sse = require('./sse');
const grpc = require('./grpc');
const subscription = require('./graphql-subscriptions');
const http = require('./http');

const REQUIRED = ['id', 'describeOperation', 'buildRequest', 'classify', 'execute', 'classifyResult', 'confirmationMethod'];
const handlers = new Map();

function register(handler) {
  const missing = REQUIRED.filter((name) => handler == null || (name === 'id' ? typeof handler.id !== 'string' : typeof handler[name] !== 'function'));
  if (missing.length) throw new Error(`A protocol handler needs: ${missing.join(', ')}.`);
  handlers.set(handler.id, handler);
  return handler;
}

register(rest);
register(graphql);
register(websocket);
register(sse);
register(grpc);
register(subscription);

/** The handler for an operation. Anything that is not GraphQL is REST. */
function handlerFor(operation) {
  return handlers.get(operation && operation.protocol === 'graphql' ? 'graphql' : 'rest');
}

const get = (id) => handlers.get(id) || null;
const ids = () => [...handlers.keys()];

module.exports = { register, get, ids, handlerFor, sendOnce: http.sendOnce, classifyMethod: http.classifyMethod };
