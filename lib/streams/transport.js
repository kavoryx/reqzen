// The guarded transport a stream handler gets as ctx.transport.openStream. It binds the environment's policy, the limits and the cancel signal,
// so a handler cannot open a connection any other way.
const { openWebSocket } = require('./websocket');
const { openSse } = require('./sse');
const { openGrpc } = require('./grpc');
const { openSubscription } = require('./subscription');

const OPENERS = { websocket: openWebSocket, sse: openSse, grpc: openGrpc, subscription: openSubscription };

function createStreamTransport({ policy, limits, schema, openers = OPENERS } = {}) {
  return {
    async openStream(request, options = {}) {
      const open = openers[request && request.protocol];
      if (!open) throw new Error(`There is no ${request && request.protocol} transport.`);
      if (request.protocol === 'grpc') {
        const service = schema && schema.services[request.service];
        const rpc = service && service.methods.find((m) => m.name === request.rpc);
        if (!rpc) throw new Error(`The method ${request.service}/${request.rpc} is not in the loaded schema.`);
        return open({ url: request.url, rpc: { ...rpc, service: request.service }, schema, metadata: request.metadata, deadlineMs: request.deadlineMs, messages: request.messages, policy, limits, signal: options.signal });
      }
      if (request.protocol === 'subscription') {
        return open({
          transport: request.transport, url: request.url, headers: request.headers, query: request.query, variables: request.variables, operationName: request.operationName,
          connectionParams: request.connectionParams, policy, limits, signal: options.signal,
        });
      }
      return open({
        url: request.url, headers: request.headers, policy, limits, signal: options.signal,
        ...(request.protocol === 'sse' ? { reconnect: request.reconnect === true, lastEventId: request.lastEventId || '' } : {}),
      });
    },
  };
}

module.exports = { createStreamTransport, OPENERS };
