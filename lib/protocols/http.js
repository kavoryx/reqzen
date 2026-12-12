// Shared pieces for the two HTTP request/response protocols (REST and GraphQL). No network modules here: the only way out is ctx.transport.
const resultClassifier = require('../resultClassifier');

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** read / write / destructive for an HTTP method. Anything unknown is treated as a write. */
function classifyMethod(method) {
  const upper = String(method || '').toUpperCase();
  if (READ_METHODS.has(upper)) return 'read';
  if (upper === 'DELETE') return 'destructive';
  return 'write';
}

/**
 * One request, one response, as events: open, message (the response), close. A failure is an `error` event that carries the
 * original error object, so callers can rethrow exactly what the transport threw.
 */
async function* executeHttp(request, ctx) {
  if (!ctx || !ctx.transport || typeof ctx.transport.send !== 'function') {
    yield { type: 'error', kind: 'policy', message: 'No transport was provided.', error: new Error('No transport was provided.') };
    return;
  }
  yield { type: 'open' };
  let response;
  try {
    response = await ctx.transport.send(request, { signal: ctx.signal });
  } catch (error) {
    yield { type: 'error', kind: 'network', message: error && error.message ? String(error.message) : 'The request could not be completed.', error };
    return;
  }
  yield { type: 'message', response };
  yield { type: 'close' };
}

/** The result class for a finished list of events. `events` may be a list or a single message/error event. */
function classifyHttpResult(protocol, events, extra = {}) {
  const list = Array.isArray(events) ? events : [events];
  const failure = list.find((event) => event && event.type === 'error');
  const message = list.find((event) => event && event.type === 'message');
  const response = (message && message.response) || {};
  const error = failure ? { kind: failure.kind || 'network', message: failure.message } : (extra.error || null);
  return resultClassifier.classifyResult({ protocol, status: response.status, headers: response.headers, body: response.body, error });
}

/** Send one request through a handler and return its response, or throw what the transport threw. */
async function sendOnce(handler, request, ctx) {
  let response;
  for await (const event of handler.execute(request, ctx)) {
    if (event.type === 'error') throw event.error || new Error(event.message || 'The request could not be completed.');
    if (event.type === 'message') response = event.response;
  }
  return response;
}

module.exports = { READ_METHODS, classifyMethod, executeHttp, classifyHttpResult, sendOnce };
