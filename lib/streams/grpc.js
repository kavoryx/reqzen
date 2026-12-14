// A gRPC client over HTTP/2. The connection comes from connectSocket, so the environment's destination, DNS, proxy and TLS rules apply.
// Unary, server-streaming, client-streaming and bidirectional calls all use one object with the same shape as the WebSocket and SSE streams.
const http2 = require('http2');
const { connectSocket } = require('./connect');
const { AsyncQueue } = require('./queue');
const { resolveLimits, previewOf } = require('./limits');
const { frameMessage, MessageParser } = require('../grpc/messageFrames');
const { encodeMessage, decodeMessage, CodecError } = require('../grpc/codec');
const { nameOf, checkMetadata, timeoutHeader } = require('../grpc/status');

const DEFAULT_DEADLINE_MS = 30000;
const MAX_DEADLINE_MS = 3600000;

/**
 * @param {{ url: string, rpc: { service: string, name: string, input: string, output: string, clientStreaming?: boolean, serverStreaming?: boolean },
 *   schema: object, metadata?: object, deadlineMs?: number, messages?: object[], policy?: object, signal?: AbortSignal, limits?: object }} options
 * Events: { type: 'headers', headers }, { type: 'sent', data, size }, { type: 'message', data, size, truncated? }, then one { type: 'close', by, clean, code, status, reason, trailers }.
 */
async function openGrpc({ url, rpc, schema, metadata, deadlineMs, messages = [], policy, signal, limits: limitInput, timeoutMs }) {
  const limits = resolveLimits(limitInput);
  if (!rpc || !rpc.service || !rpc.name) throw new Error('Choose a method to call.');
  const extra = checkMetadata(metadata);
  const deadline = Math.min(MAX_DEADLINE_MS, Math.max(1, Math.floor(Number(deadlineMs) || DEFAULT_DEADLINE_MS)));
  const single = !rpc.clientStreaming;
  if (single && messages.length !== 1) throw new Error(`${rpc.name} takes exactly one request message.`);
  // Encode before connecting, so a mistake in the message is reported without opening anything.
  const first = messages.map((m) => { try { return encodeMessage(schema, rpc.input, m); } catch (e) { throw e instanceof CodecError ? Object.assign(new Error(`The request message is not valid. ${e.message}`), { invalidMessage: true }) : e; } });

  const conn = await connectSocket(url, policy, { signal, timeoutMs, alpn: ['h2'] });
  if (conn.secure && conn.socket.alpnProtocol !== 'h2') { conn.socket.destroy(); throw Object.assign(new Error('The server does not offer HTTP/2, which gRPC needs.'), { handshake: true }); }
  const session = http2.connect(conn.url.origin, { createConnection: () => conn.socket, settings: { enablePush: false } });
  const queue = new AsyncQueue();
  let by = ''; let finished = false; let sentCount = 0; let halfClosed = false;
  let trailers = null; let responseHeaders = null;
  let deadlineTimer = null; let durationTimer = null;

  const finish = (event) => {
    if (finished) return;
    finished = true;
    clearTimeout(deadlineTimer); clearTimeout(durationTimer);
    queue.push({ type: 'close', by: by || 'server', ...event });
    queue.end();
    try { session.destroy(); } catch { /* already closed */ }
    conn.socket.destroy();
  };
  const fail = (error, kind = 'network') => { if (!finished) { queue.push({ type: 'error', kind, message: error.message, error }); finish({ clean: false, code: 2, status: 'UNKNOWN', reason: error.message }); } };
  session.on('error', (error) => fail(error));
  session.on('close', () => { if (!finished) finish({ clean: false, code: 14, status: 'UNAVAILABLE', reason: 'The connection closed before the call finished.' }); });

  const headers = {
    ':method': 'POST', ':path': `/${rpc.service}/${rpc.name}`, ':scheme': conn.secure ? 'https' : 'http', ':authority': conn.url.host,
    'content-type': 'application/grpc', te: 'trailers', 'user-agent': 'reqzen-grpc', 'grpc-accept-encoding': 'identity', 'grpc-timeout': timeoutHeader(deadline), ...extra,
  };
  const req = session.request(headers, { endStream: false });
  const parser = new MessageParser({ maxMessageBytes: limits.maxMessageBytes });
  const show = (payload, type) => {
    let text;
    try { text = JSON.stringify(decodeMessage(schema, type, payload)); } catch (error) { text = `(could not be read: ${error.message})`; }
    return previewOf(Buffer.from(text, 'utf8'), false, limits.previewBytes);
  };

  req.on('response', (h) => {
    responseHeaders = h;
    const status = Number(h[':status']);
    const type = String(h['content-type'] || '');
    const metadataOnly = Object.fromEntries(Object.entries(h).filter(([k]) => !k.startsWith(':')).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v)]));
    if (status !== 200 || !/^application\/grpc/i.test(type)) {
      if (h['grpc-status'] === undefined) { req.close(http2.constants.NGHTTP2_CANCEL); fail(Object.assign(new Error(status !== 200 ? `The server answered HTTP ${status}, not gRPC.` : 'The server did not answer with gRPC.'), { handshake: true }), 'handshake'); return; }
    }
    queue.push({ type: 'headers', headers: metadataOnly });
    if (h['grpc-status'] !== undefined) trailers = h;   // a "trailers-only" answer carries the status in the headers
  });
  req.on('data', (chunk) => {
    if (finished) return;
    try {
      for (const payload of parser.push(chunk)) queue.push({ type: 'message', ...show(payload, rpc.output), size: payload.length });
    } catch (error) { req.close(http2.constants.NGHTTP2_CANCEL); fail(error, error.tooLarge ? 'limit' : 'protocol'); }
  });
  req.on('trailers', (t) => { trailers = t; });
  req.on('error', (error) => fail(error));
  req.on('close', () => {
    if (finished) return;
    if (by) { finish({ clean: true, code: 1, status: 'CANCELLED', reason: '' }); return; }
    const t = trailers || responseHeaders || {};
    if (t['grpc-status'] === undefined) { finish({ clean: false, code: 2, status: 'UNKNOWN', reason: 'The server ended the call without a status.' }); return; }
    const code = Number(t['grpc-status']);
    let message = '';
    try { message = decodeURIComponent(String(t['grpc-message'] || '')); } catch { message = String(t['grpc-message'] || ''); }
    const detail = Object.fromEntries(Object.entries(t).filter(([k]) => !k.startsWith(':') && !k.startsWith('grpc-')).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v)]));
    finish({ clean: code === 0, code, status: nameOf(code), reason: code === 0 ? '' : `${nameOf(code)}${message ? `: ${message}` : ''}`, ...(Object.keys(detail).length ? { trailers: detail } : {}) });
  });

  const write = (payload) => new Promise((resolve, reject) => {
    if (finished || req.closed || req.destroyed) { reject(new Error('The call is closed.')); return; }
    if (halfClosed) { reject(new Error('You already finished sending on this call.')); return; }
    req.write(frameMessage(payload), (error) => (error ? reject(error) : resolve()));
  });
  const emitSent = (payload) => { sentCount += 1; queue.push({ type: 'sent', ...show(payload, rpc.input), size: payload.length }); };
  for (const payload of first) { await write(payload); emitSent(payload); }
  if (single) { halfClosed = true; req.end(); }

  // The call ends at its deadline whether or not the server notices; the server is also told through grpc-timeout.
  deadlineTimer = setTimeout(() => { by = by || 'deadline'; req.close(http2.constants.NGHTTP2_CANCEL); finish({ clean: false, code: 4, status: 'DEADLINE_EXCEEDED', reason: `DEADLINE_EXCEEDED: the call did not finish within ${deadline} ms.` }); }, deadline);
  deadlineTimer.unref?.();
  durationTimer = setTimeout(() => { by = by || 'limit'; req.close(http2.constants.NGHTTP2_CANCEL); finish({ clean: true, code: 1, status: 'CANCELLED', reason: 'Maximum duration reached' }); }, limits.maxDurationMs);
  durationTimer.unref?.();
  if (signal) signal.addEventListener('abort', () => { by = by || 'user'; if (!finished) { queue.push({ type: 'error', kind: 'cancelled', message: 'The call was cancelled.', error: Object.assign(new Error('The call was cancelled.'), { cancelled: true, name: 'AbortError' }) }); req.close(http2.constants.NGHTTP2_CANCEL); finish({ clean: false, code: 1, status: 'CANCELLED', reason: 'Cancelled' }); } }, { once: true });

  return {
    info: { protocol: 'grpc', url: conn.url.href, rpc: `${rpc.service}/${rpc.name}`, deadlineMs: deadline, limits, ...(conn.via ? { via: conn.via } : {}), ...(conn.warnings ? { warnings: conn.warnings } : {}) },
    events: queue,
    /** Sends one more request message (client-streaming and bidirectional calls). `data` is JSON text. */
    async send(data) {
      if (single) throw new Error(`${rpc.name} takes one request message, which was sent when the call started.`);
      let json;
      try { json = typeof data === 'string' ? JSON.parse(data) : data; } catch { throw new Error('The message is not valid JSON.'); }
      let payload;
      try { payload = encodeMessage(schema, rpc.input, json); } catch (e) { throw new Error(`The request message is not valid. ${e.message}`); }
      if (payload.length > limits.maxMessageBytes) throw new Error('The message is larger than the limit.');
      await write(payload); sentCount += 1;
      return { size: payload.length };
    },
    /** Tells the server there are no more request messages. The call stays open for its answer. */
    end() { if (!halfClosed && !finished) { halfClosed = true; req.end(); } },
    stop() { by = by || 'user'; if (!finished) { req.close(http2.constants.NGHTTP2_CANCEL); finish({ clean: true, code: 1, status: 'CANCELLED', reason: '' }); } },
    close() { this.stop(); },
    get sent() { return sentCount; },
  };
}

module.exports = { openGrpc, DEFAULT_DEADLINE_MS, MAX_DEADLINE_MS };
