// Open streams, kept in the main process. Each one has a ring buffer of events, a state, and the stream object that sends and stops.
// The page reads new events by polling (`poll`), so nothing is pushed to it and nothing can pile up in the window.
const crypto = require('crypto');
const protocols = require('../protocols');
const { RingBuffer } = require('./ringBuffer');
const { createStreamTransport } = require('./transport');
const { resolveLimits } = require('./limits');

const MAX_SESSIONS = 8;

/** The buffer as text: one JSON object per line, or a readable log. */
function exportEvents(events, format = 'ndjson') {
  if (format === 'text') {
    return events.map((e) => {
      const at = new Date(e.at || 0).toISOString();
      if (e.type === 'message' || e.type === 'sent') return `${at} ${e.type === 'sent' ? '>' : '<'} ${e.event && e.event !== 'message' ? `[${e.event}] ` : ''}${e.data}${e.truncated ? ` … (${e.size} bytes in all)` : ''}`;
      return `${at} · ${e.type}${e.message ? `: ${e.message}` : ''}${e.reason ? `: ${e.reason}` : ''}`;
    }).join('\n') + (events.length ? '\n' : '');
  }
  return events.map((e) => JSON.stringify(e)).join('\n') + (events.length ? '\n' : '');
}

function createStreamSessions({ openTransport = createStreamTransport, now = Date.now, redact = (text) => text } = {}) {
  const sessions = new Map();

  const evict = () => {
    if (sessions.size < MAX_SESSIONS) return true;
    for (const [id, session] of sessions) if (session.state === 'closed') { sessions.delete(id); return true; }
    return false;
  };

  /** Safe copy of an event for the page: secrets that a server echoed back are masked. */
  const shown = (event) => (typeof event.data === 'string' ? { ...event, data: redact(event.data) } : event);

  function open({ protocol, url, headers, policy, limits: limitInput, reconnect = false, lastEventId = '', context = {}, schema = null, inputs = {} }) {
    const handler = protocols.get(protocol);
    if (!handler || !['websocket', 'sse', 'grpc', 'subscription'].includes(protocol)) throw new Error('That protocol is not available.');
    if (!evict()) throw new Error(`Only ${MAX_SESSIONS} streams can be open at once. Stop one first.`);
    const limits = resolveLimits(limitInput);
    const id = `stream-${crypto.randomUUID()}`;
    const buffer = new RingBuffer(limits.bufferEvents);
    const controller = new AbortController();
    const session = { id, protocol, url, state: 'connecting', buffer, controller, stream: null, info: null, context, limits, startedAt: now(), endedAt: null, sent: 0, received: 0 };
    sessions.set(id, session);
    const record = (event) => buffer.push({ at: now(), ...event });
    const request = handler.buildRequest({ protocol }, { url, headers, reconnect, lastEventId, ...inputs });
    const transport = openTransport({ policy, limits, schema });
    (async () => {
      for await (const event of handler.execute(request, { transport, signal: controller.signal })) {
        if (event.type === 'open') {
          session.stream = event.stream; session.info = event.info; session.state = 'open';
          record({ type: 'open', status: event.info && event.info.status, via: event.info && event.info.via, warnings: event.info && event.info.warnings });
        } else if (event.type === 'message') {
          session.received += 1;
          const { type, ...rest } = event;
          record({ type, ...rest });
        } else if (event.type === 'error') {
          record({ type: 'error', kind: event.kind, message: event.message });
        } else if (event.type === 'close') {
          session.state = 'closed'; session.endedAt = now();
          record({ type: 'close', by: event.by, clean: event.clean, code: event.code, reason: event.reason });
        } else {
          record({ ...event });
        }
      }
      if (session.state !== 'closed') { session.state = 'closed'; session.endedAt = now(); }
    })().catch((error) => { record({ type: 'error', kind: 'network', message: error.message }); session.state = 'closed'; session.endedAt = now(); });
    return { id, protocol, limits };
  }

  const get = (id) => sessions.get(id) || null;

  async function send(id, { data, binary = false }) {
    const session = get(id);
    if (!session) throw new Error('That stream is not open any more.');
    if (session.state !== 'open' || !session.stream) throw new Error('The stream is not open.');
    const result = await session.stream.send(data, { binary });
    session.sent += 1;
    session.buffer.push({ at: now(), type: 'sent', data: String(data).slice(0, session.limits.previewBytes), binary, size: result && result.size, ...(String(data).length > session.limits.previewBytes ? { truncated: true } : {}) });
    return { ok: true, size: result && result.size };
  }

  /** Half-close: no more messages from this side (gRPC client-streaming and bidirectional calls). */
  function end(id) {
    const session = get(id);
    if (!session || session.state !== 'open' || !session.stream || typeof session.stream.end !== 'function') return false;
    session.stream.end();
    return true;
  }

  function stop(id) {
    const session = get(id);
    if (!session) return false;
    if (session.state === 'closed') return true;
    if (session.stream) session.stream.stop(); else session.controller.abort();
    return true;
  }

  function poll(id, since = 0, limit = 500) {
    const session = get(id);
    if (!session) return null;
    const page = session.buffer.since(since, limit);
    return {
      state: session.state, protocol: session.protocol, url: session.url, info: session.info && { status: session.info.status, via: session.info.via, warnings: session.info.warnings },
      events: page.events.map(shown), last: page.last, missed: page.missed, total: page.total, dropped: page.dropped,
      sent: session.sent, received: session.received, limits: session.limits, startedAt: session.startedAt, endedAt: session.endedAt,
    };
  }

  const exportText = (id, format) => { const s = get(id); return s ? exportEvents(s.buffer.toArray().map(shown), format) : null; };
  const release = (id) => { const s = get(id); if (!s) return false; stop(id); sessions.delete(id); return true; };
  const closeAll = () => { for (const id of [...sessions.keys()]) release(id); };
  const list = () => [...sessions.values()].map((s) => ({ id: s.id, protocol: s.protocol, url: s.url, state: s.state }));

  return { open, send, end, stop, poll, exportText, release, closeAll, list, get };
}

module.exports = { createStreamSessions, exportEvents, MAX_SESSIONS };
