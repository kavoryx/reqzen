// A Server-Sent Events client. The connection comes from connectSocket, so the environment's destination, DNS, proxy and TLS rules apply.
const http = require('http');
const { connectSocket } = require('./connect');
const { AsyncQueue } = require('./queue');
const { resolveLimits, previewOf } = require('./limits');
const { checkHeaders } = require('./websocket');

const MAX_RECONNECTS = 5;
const MIN_RETRY_MS = 1000;
const DEFAULT_RETRY_MS = 3000;
const RESERVED = new Set(['accept', 'cache-control', 'last-event-id']);

/** Splits a byte stream into SSE events. Handles CR, LF and CRLF, a leading BOM, comments, `retry:` and `id:`. */
class EventParser {
  constructor({ maxEventBytes }) { this.max = maxEventBytes; this.text = ''; this.reset(); this.lastId = ''; this.retry = null; this.first = true; this.decoder = new (require('string_decoder').StringDecoder)('utf8'); }
  reset() { this.data = []; this.event = ''; this.size = 0; }

  push(chunk) {
    let text = this.decoder.write(chunk);
    if (this.first) { text = text.replace(/^﻿/, ''); this.first = false; }
    this.text += text;
    const out = [];
    for (;;) {
      const match = /\r\n|\n|\r/.exec(this.text);
      if (!match) break;
      // A lone CR at the very end could be the first half of CRLF; wait for more.
      if (match[0] === '\r' && match.index + 1 === this.text.length) break;
      const line = this.text.slice(0, match.index);
      this.text = this.text.slice(match.index + match[0].length);
      const event = this.line(line);
      if (event) out.push(event);
    }
    if (this.text.length > this.max) throw Object.assign(new Error('An event is larger than the limit.'), { tooLarge: true });
    return out;
  }

  line(line) {
    if (line === '') {
      if (!this.data.length) { this.event = ''; return null; }
      const event = { event: this.event || 'message', data: this.data.join('\n'), id: this.lastId };
      this.reset();
      return event;
    }
    if (line.startsWith(':')) return null;
    const at = line.indexOf(':');
    const field = at === -1 ? line : line.slice(0, at);
    let value = at === -1 ? '' : line.slice(at + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'data') { this.size += value.length + 1; if (this.size > this.max) throw Object.assign(new Error('An event is larger than the limit.'), { tooLarge: true }); this.data.push(value); }
    else if (field === 'event') this.event = value;
    else if (field === 'id' && !value.includes('\0')) this.lastId = value;
    else if (field === 'retry' && /^\d+$/.test(value)) this.retry = Number(value);
    return null;
  }
}

/**
 * @param {{ url: string, headers?: object, policy?: object, signal?: AbortSignal, limits?: object, reconnect?: boolean, lastEventId?: string }} options
 * Events: { type: 'message', event, data, id, size, truncated? }, { type: 'reconnecting', attempt, inMs }, and one final { type: 'close', by, clean }.
 */
async function openSse({ url, headers, policy, signal, limits: limitInput, reconnect = false, lastEventId = '', timeoutMs }) {
  const limits = resolveLimits(limitInput);
  const sent = {};
  for (const [name, value] of Object.entries(checkHeaders(headers))) if (!RESERVED.has(name.toLowerCase())) sent[name] = value;
  const queue = new AsyncQueue();
  let by = '';
  let finished = false;
  let current = null;   // the open response, so Stop can end it
  let attempts = 0;
  let id = lastEventId;
  let retryMs = DEFAULT_RETRY_MS;
  let reconnectTimer = null;
  let info = null;

  const finish = (event) => {
    if (finished) return;
    finished = true;
    clearTimeout(reconnectTimer); clearTimeout(durationTimer);
    queue.push({ type: 'close', by: by || 'server', ...event });
    queue.end();
    if (current) current.destroy();
  };
  const fail = (error, kind = 'network') => { if (!finished) { queue.push({ type: 'error', kind, message: error.message, error }); finish({ clean: false }); } };

  const connect = async () => {
    const conn = await connectSocket(url, policy, { signal, timeoutMs });
    const web = conn.url;
    return new Promise((resolve, reject) => {
      const agent = new http.Agent({ keepAlive: false });
      agent.createConnection = () => conn.socket;
      const req = http.request({
        agent, method: 'GET', hostname: web.hostname, port: web.port || (conn.secure ? 443 : 80), path: `${web.pathname}${web.search}`,
        headers: { ...sent, Accept: 'text/event-stream', 'Cache-Control': 'no-cache', ...(id ? { 'Last-Event-ID': id } : {}) },
      }, (res) => {
        const type = String(res.headers['content-type'] || '');
        if (res.statusCode !== 200 || !/text\/event-stream/i.test(type)) {
          res.resume(); conn.socket.destroy();
          reject(Object.assign(new Error(res.statusCode !== 200 ? `The server answered HTTP ${res.statusCode}, not an event stream.` : 'The server did not answer with an event stream.'), { status: res.statusCode, handshake: true }));
          return;
        }
        resolve({ res, conn });
      });
      req.on('error', (error) => { conn.socket.destroy(); reject(error); });
      req.end();
    });
  };

  const pump = ({ res, conn }) => {
    current = conn.socket;
    const parser = new EventParser({ maxEventBytes: limits.maxMessageBytes });
    if (id) parser.lastId = id;
    res.on('data', (chunk) => {
      if (finished) return;
      try {
        for (const event of parser.push(chunk)) {
          id = event.id || id;
          queue.push({ type: 'message', event: event.event, id: event.id, ...previewOf(Buffer.from(event.data, 'utf8'), false, limits.previewBytes) });
        }
        if (parser.retry !== null) retryMs = Math.max(MIN_RETRY_MS, parser.retry);
      } catch (error) { res.destroy(); fail(error, error.tooLarge ? 'limit' : 'protocol'); }
    });
    let over = false;   // 'end' and the socket's 'close' both report the same ending; handle it once
    const ended = (error, clean = false) => {
      if (finished || over) return;
      over = true;
      if (by) { finish({ clean: true }); return; }
      // Only a lost connection is retried. A stream the server finished on purpose stays finished.
      if (reconnect && !clean && attempts < MAX_RECONNECTS) {
        attempts += 1;
        queue.push({ type: 'reconnecting', attempt: attempts, inMs: retryMs });
        reconnectTimer = setTimeout(() => { connect().then(pump).catch((e) => fail(e)); }, retryMs);
        return;
      }
      if (error) fail(error); else finish({ clean: true });
    };
    res.on('end', () => ended(null, true));
    res.on('error', (error) => ended(error));
    conn.socket.on('close', () => ended(null));
  };

  const first = await connect();
  info = { protocol: 'sse', url: first.conn.url.href, status: 200, headers: Object.fromEntries(Object.entries(first.res.headers).map(([k, v]) => [k, Array.isArray(v) ? v.join(', ') : String(v)])), limits, reconnect, ...(first.conn.via ? { via: first.conn.via } : {}), ...(first.conn.warnings ? { warnings: first.conn.warnings } : {}) };
  const durationTimer = setTimeout(() => { by = by || 'limit'; finish({ clean: true }); }, limits.maxDurationMs);
  durationTimer.unref?.();
  pump(first);
  if (signal) signal.addEventListener('abort', () => { by = by || 'user'; if (!finished) { queue.push({ type: 'error', kind: 'cancelled', message: 'The connection was cancelled.', error: Object.assign(new Error('The connection was cancelled.'), { cancelled: true, name: 'AbortError' }) }); finish({ clean: false }); } }, { once: true });

  return {
    info,
    events: queue,
    async send() { throw new Error('An event stream only receives; there is nothing to send.'); },
    stop() { by = by || 'user'; finish({ clean: true }); },
    close() { this.stop(); },
  };
}

module.exports = { openSse, EventParser };
