// The Server-Sent Events handler. A stream that only receives is a read. Reconnecting is off unless the request turns it on.
const stream = require('./stream');

const handler = {
  id: 'sse',
  describeOperation() { return { protocol: 'sse' }; },
  buildRequest(_operation, inputs = {}) {
    return {
      protocol: 'sse', kind: 'connect', method: 'GET', url: String(inputs.url || ''), headers: { ...(inputs.headers || {}) },
      reconnect: inputs.reconnect === true, lastEventId: String(inputs.lastEventId || ''),
    };
  },
  classify: stream.classifyStreamRequest,
  confirmationMethod: stream.streamConfirmationMethod,
  execute: stream.executeStream,
  classifyResult: stream.classifyStreamResult,
};

module.exports = handler;
