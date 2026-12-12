// The gRPC handler. Whether a call reads or writes is an assumption (a name that starts with Get or List is a read), shown to the user and editable:
// `inputs.callClass` overrides it. Calls open only through ctx.transport.openStream.
const stream = require('./stream');
const { defaultCallClass } = require('../grpc/status');

const handler = {
  id: 'grpc',
  describeOperation(operation) { return { protocol: 'grpc', ...(operation && operation.rpc ? { grpcMethod: operation.rpc } : {}) }; },
  /** Pure. `kind: 'message'` builds one more request message on an open call. */
  buildRequest(_operation, inputs = {}) {
    if (inputs.kind === 'message') return { protocol: 'grpc', kind: 'message', data: typeof inputs.data === 'string' ? inputs.data : JSON.stringify(inputs.data ?? {}) };
    const callClass = inputs.callClass === 'read' || inputs.callClass === 'write' ? inputs.callClass : defaultCallClass(inputs.rpc);
    return {
      protocol: 'grpc', kind: 'connect', method: 'POST', url: String(inputs.url || ''), service: String(inputs.service || ''), rpc: String(inputs.rpc || ''),
      callClass, metadata: { ...(inputs.metadata || {}) }, deadlineMs: Number(inputs.deadlineMs) || 0, messages: Array.isArray(inputs.messages) ? inputs.messages.slice() : [],
    };
  },
  /** The call's own class decides; every further message on an open call is a write. */
  classify(request) {
    if (request && request.kind === 'message') return 'write';
    return request && request.callClass === 'write' ? 'write' : 'read';
  },
  confirmationMethod(_operation, _method, body) { return body && body.kind === 'connect' && body.callClass === 'write' ? 'POST' : body && body.kind === 'message' ? 'POST' : 'GET'; },
  execute: stream.executeStream,
  classifyResult: stream.classifyStreamResult,
};

module.exports = handler;
