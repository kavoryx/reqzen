// Shared pieces for streaming protocols (WebSocket, SSE, and later gRPC and subscriptions). No network modules: the stream comes from ctx.transport.openStream.
const READ_KINDS = new Set(['connect', 'open', '']);

/** Connect is a read; sending a message is a write. */
function classifyStreamRequest(request) {
  const kind = request && request.kind ? String(request.kind) : 'connect';
  return READ_KINDS.has(kind) ? 'read' : 'write';
}

/** What the saved confirmation settings are looked up with: a message send is a write (POST); connecting is a read (GET). */
function streamConfirmationMethod(_operation, _method, body) {
  return body && body.kind && !READ_KINDS.has(String(body.kind)) ? 'POST' : 'GET';
}

/**
 * Opens the stream through the guarded transport and turns what it produces into handler events.
 * The first event is { type: 'open', info, stream }: `stream` lets the session send messages and stop. Every stream ends with `close` or `error`.
 */
async function* executeStream(request, ctx) {
  if (!ctx || !ctx.transport || typeof ctx.transport.openStream !== 'function') {
    yield { type: 'error', kind: 'policy', message: 'No transport was provided.', error: new Error('No transport was provided.') };
    return;
  }
  let stream;
  try {
    stream = await ctx.transport.openStream(request, { signal: ctx.signal });
  } catch (error) {
    yield { type: 'error', kind: error && error.handshake ? 'handshake' : 'network', message: error && error.message ? String(error.message) : 'The connection could not be opened.', error };
    return;
  }
  yield { type: 'open', info: stream.info, stream };
  try {
    for await (const event of stream.events) yield event;
  } catch (error) {
    yield { type: 'error', kind: 'network', message: error && error.message ? String(error.message) : 'The stream failed.', error };
  }
}

/** success: ended normally or stopped by the user. partial: stopped at the maximum duration. failed: closed unexpectedly. */
function classifyStreamResult(events) {
  const list = Array.isArray(events) ? events : [events];
  const error = list.find((event) => event && event.type === 'error');
  const close = [...list].reverse().find((event) => event && event.type === 'close');
  if (error) {
    const policy = error.kind === 'policy';
    return { class: policy ? 'policy-blocked' : 'network-error', reasons: [error.message || (policy ? 'The connection was blocked before it was opened.' : 'The connection could not be completed.')] };
  }
  if (!close) return { class: 'network-error', reasons: ['The stream never opened.'] };
  if (close.by === 'limit') return { class: 'partial', reasons: ['Stopped at the maximum duration.'] };
  if (close.clean === false) return { class: 'failed', reasons: [close.reason || 'The connection ended without a proper close.'] };
  return { class: 'success', reasons: [] };
}

module.exports = { classifyStreamRequest, streamConfirmationMethod, executeStream, classifyStreamResult };
