// The WebSocket handler. Connecting is a read; every message sent is a write.
const stream = require('./stream');

const handler = {
  id: 'websocket',
  describeOperation() { return { protocol: 'websocket' }; },
  /** Pure. `kind: 'message'` builds a message send; anything else builds the connection. */
  buildRequest(_operation, inputs = {}) {
    if (inputs.kind === 'message') return { protocol: 'websocket', kind: 'message', data: String(inputs.data ?? ''), binary: inputs.binary === true };
    return { protocol: 'websocket', kind: 'connect', method: 'GET', url: String(inputs.url || ''), headers: { ...(inputs.headers || {}) } };
  },
  classify: stream.classifyStreamRequest,
  confirmationMethod: stream.streamConfirmationMethod,
  execute: stream.executeStream,
  classifyResult: stream.classifyStreamResult,
};

module.exports = handler;
