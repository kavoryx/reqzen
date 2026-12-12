// A WebSocket client over a socket from connectSocket (so the environment's destination, DNS, proxy and TLS rules apply).
const { OPCODES, acceptKey, newKey, encodeFrame, closePayload, FrameParser } = require('../ws/frames');
const { connectSocket } = require('./connect');
const { AsyncQueue } = require('./queue');
const { resolveLimits, previewOf } = require('./limits');

const MAX_HANDSHAKE_BYTES = 16 * 1024;
const CLOSE_GRACE_MS = 2000;
const RESERVED = new Set(['host', 'upgrade', 'connection', 'sec-websocket-key', 'sec-websocket-version', 'content-length', 'transfer-encoding']);

function checkHeaders(headers) {
  const out = {};
  for (const [name, value] of Object.entries(headers || {})) {
    if (!/^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/.test(name)) throw new Error(`"${name}" is not a valid header name.`);
    if (/[\r\n]/.test(String(value))) throw new Error(`The value of ${name} contains a line break.`);
    if (!RESERVED.has(name.toLowerCase())) out[name] = String(value);
  }
  return out;
}

async function readHandshake(socket, timeoutMs) {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const timer = setTimeout(() => done(new Error('The server did not complete the WebSocket handshake in time.')), timeoutMs);
    const done = (error, value) => {
      clearTimeout(timer); socket.off('data', onData); socket.off('error', onError); socket.off('close', onClose);
      if (error) reject(error); else resolve(value);
    };
    const onError = (error) => done(error);
    const onClose = () => done(new Error('The server closed the connection during the WebSocket handshake.'));
    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      const end = buffer.indexOf('\r\n\r\n');
      if (end === -1) { if (buffer.length > MAX_HANDSHAKE_BYTES) done(new Error('The handshake response is too large.')); return; }
      done(null, { head: buffer.subarray(0, end).toString('latin1'), rest: buffer.subarray(end + 4) });
    };
    socket.on('data', onData); socket.once('error', onError); socket.once('close', onClose);
  });
}

function parseHead(head) {
  const lines = head.split('\r\n');
  const match = /^HTTP\/1\.[01] (\d{3})/.exec(lines[0] || '');
  const headers = {};
  for (const line of lines.slice(1)) {
    const at = line.indexOf(':');
    if (at > 0) headers[line.slice(0, at).trim().toLowerCase()] = line.slice(at + 1).trim();
  }
  return { status: match ? Number(match[1]) : 0, headers };
}

/**
 * @returns {Promise<{ info: object, events: AsyncIterable, send: Function, close: Function, stop: Function }>}
 * Events: { type: 'message', data, binary, size, truncated? } and one final { type: 'close', code, reason, clean, by }.
 */
async function openWebSocket({ url, headers, policy, signal, limits: limitInput, timeoutMs, subprotocols }) {
  const limits = resolveLimits(limitInput);
  const conn = await connectSocket(url, policy, { signal, timeoutMs });
  const { socket, url: web } = conn;
  const key = newKey();
  const sent = checkHeaders(headers);
  const lines = [`GET ${web.pathname}${web.search} HTTP/1.1`, `Host: ${web.host}`, 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Key: ${key}`, 'Sec-WebSocket-Version: 13',
    ...(subprotocols && subprotocols.length ? [`Sec-WebSocket-Protocol: ${subprotocols.join(', ')}`] : []),
    ...Object.entries(sent).map(([name, value]) => `${name}: ${value}`)];
  socket.write(`${lines.join('\r\n')}\r\n\r\n`);
  let handshake;
  try { handshake = await readHandshake(socket, timeoutMs || 15000); } catch (error) { socket.destroy(); throw error; }
  const response = parseHead(handshake.head);
  if (response.status !== 101) {
    socket.destroy();
    throw Object.assign(new Error(`The server did not accept the WebSocket connection (HTTP ${response.status || 'no status'}).`), { status: response.status, handshake: true });
  }
  if (response.headers['sec-websocket-accept'] !== acceptKey(key)) {
    socket.destroy();
    throw Object.assign(new Error('The server answered the WebSocket handshake with a wrong key, so it was refused.'), { handshake: true });
  }

  // When we offered subprotocols, the server must pick one of them (or none, which is refused here because a subscription needs it).
  const chosen = String(response.headers['sec-websocket-protocol'] || '').trim();
  if (subprotocols && subprotocols.length && !subprotocols.includes(chosen)) {
    socket.destroy();
    throw Object.assign(new Error(`The server did not agree to the ${subprotocols.join(' or ')} protocol${chosen ? ` (it chose ${chosen})` : ''}.`), { handshake: true });
  }

  const queue = new AsyncQueue();
  const parser = new FrameParser({ maxFrameBytes: limits.maxMessageBytes });
  let by = '';          // 'user' | 'limit' | 'server'
  let closing = false;
  let finished = false;
  let fragments = null; // { opcode, parts, size }
  let graceTimer = null;
  let durationTimer = null;

  const finish = (event) => {
    if (finished) return;
    finished = true;
    clearTimeout(graceTimer); clearTimeout(durationTimer);
    queue.push({ type: 'close', by: by || 'server', ...event });
    queue.end();
    socket.destroy();
  };
  const write = (opcode, payload) => new Promise((resolve, reject) => {
    if (finished || socket.destroyed || !socket.writable) { reject(new Error('The connection is closed.')); return; }
    socket.write(encodeFrame({ opcode, payload, mask: true }), (error) => (error ? reject(error) : resolve()));
  });
  const beginClose = (code, reason, who) => {
    if (closing || finished) return;
    closing = true; by = by || who;
    write(OPCODES.close, closePayload(code, reason)).catch(() => {});
    graceTimer = setTimeout(() => finish({ code: 1006, reason: 'The server did not finish closing.', clean: false }), CLOSE_GRACE_MS);
  };

  const deliver = (opcode, parts, size) => {
    const buffer = parts.length === 1 ? parts[0] : Buffer.concat(parts);
    queue.push({ type: 'message', ...previewOf(buffer, opcode === OPCODES.binary, limits.previewBytes), size });
  };
  const onFrame = (frame) => {
    if (frame.opcode === OPCODES.ping) { write(OPCODES.pong, frame.payload).catch(() => {}); return; }
    if (frame.opcode === OPCODES.pong) return;
    if (frame.opcode === OPCODES.close) {
      const code = frame.payload.length >= 2 ? frame.payload.readUInt16BE(0) : 1005;
      const reason = frame.payload.subarray(2).toString('utf8');
      if (!closing) { closing = true; write(OPCODES.close, frame.payload.subarray(0, 2)).catch(() => {}); }
      finish({ code, reason, clean: true });
      return;
    }
    if (frame.opcode === OPCODES.text || frame.opcode === OPCODES.binary) {
      if (fragments) throw Object.assign(new Error('A new message started before the last one ended.'), { wsCode: 1002, protocol: true });
      if (frame.fin) deliver(frame.opcode, [frame.payload], frame.payload.length);
      else fragments = { opcode: frame.opcode, parts: [frame.payload], size: frame.payload.length };
      return;
    }
    if (frame.opcode === OPCODES.continuation) {
      if (!fragments) throw Object.assign(new Error('A continuation frame arrived with nothing to continue.'), { wsCode: 1002, protocol: true });
      fragments.parts.push(frame.payload); fragments.size += frame.payload.length;
      if (fragments.size > limits.maxMessageBytes) throw Object.assign(new Error('A message is larger than the limit.'), { wsCode: 1009, protocol: true });
      if (frame.fin) { const { opcode, parts, size } = fragments; fragments = null; deliver(opcode, parts, size); }
    }
  };
  const onData = (chunk) => {
    if (finished) return;
    try { parser.push(chunk).forEach(onFrame); } catch (error) {
      write(OPCODES.close, closePayload(error.wsCode || 1002, error.message)).catch(() => {});
      queue.push({ type: 'error', kind: 'protocol', message: error.message, error });
      finish({ code: error.wsCode || 1002, reason: error.message, clean: false });
    }
  };
  socket.on('data', onData);
  socket.on('error', (error) => { if (!finished) { queue.push({ type: 'error', kind: 'network', message: error.message, error }); finish({ code: 1006, reason: error.message, clean: false }); } });
  socket.on('close', () => finish({ code: 1006, reason: 'The connection ended without a close message.', clean: false }));
  if (handshake.rest.length) onData(handshake.rest);

  durationTimer = setTimeout(() => beginClose(1000, 'Maximum duration reached', 'limit'), limits.maxDurationMs);
  durationTimer.unref?.();
  if (signal) signal.addEventListener('abort', () => { by = by || 'user'; if (!finished) { queue.push({ type: 'error', kind: 'cancelled', message: 'The connection was cancelled.', error: Object.assign(new Error('The connection was cancelled.'), { cancelled: true, name: 'AbortError' }) }); finish({ code: 1006, reason: 'Cancelled', clean: false }); } }, { once: true });

  return {
    info: { protocol: 'websocket', url: web.href, status: 101, ...(chosen ? { subprotocol: chosen } : {}), headers: response.headers, limits, ...(conn.via ? { via: conn.via } : {}), ...(conn.warnings ? { warnings: conn.warnings } : {}) },
    events: queue,
    /** Sends one text or binary message. `data` is text, or base64 when `binary` is true. */
    async send(data, { binary = false } = {}) {
      const payload = binary ? Buffer.from(String(data), 'base64') : Buffer.from(String(data), 'utf8');
      if (payload.length > limits.maxMessageBytes) throw new Error('The message is larger than the limit.');
      await write(binary ? OPCODES.binary : OPCODES.text, payload);
      return { size: payload.length };
    },
    ping() { return write(OPCODES.ping, Buffer.alloc(0)); },
    /** The user pressed Stop. */
    stop() { beginClose(1000, 'Stopped', 'user'); },
    close(code = 1000, reason = '') { beginClose(code, reason, 'user'); },
  };
}

module.exports = { openWebSocket, checkHeaders };
