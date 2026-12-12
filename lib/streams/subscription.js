// GraphQL subscriptions over the stream transports (step S64).
//   websocket: the graphql-transport-ws protocol (connection_init, connection_ack, subscribe, next, error, complete, ping, pong).
//   sse:       the graphql-sse "distinct connections" mode, sent as a GET with the document in the query string.
// Both give the same events as the other streams: { type: 'message', event, data }, then one { type: 'close' } (or an error).
// A subscription only receives. The only thing ever written to the server is the one subscribe message, and `complete` on Stop.
const { openWebSocket } = require('./websocket');
const { openSse } = require('./sse');
const { AsyncQueue } = require('./queue');
const { resolveLimits } = require('./limits');

const SUBPROTOCOL = 'graphql-transport-ws';
const ACK_TIMEOUT_MS = 10_000;
const SUB_ID = '1';

function payloadOf({ query, variables, operationName }) {
  const payload = { query: String(query || '') };
  if (variables && typeof variables === 'object' && Object.keys(variables).length) payload.variables = variables;
  if (operationName) payload.operationName = String(operationName);
  return payload;
}

/** The address for the SSE form: the document goes in the query string. */
function sseAddress(url, request) {
  const web = new URL(url);
  const payload = payloadOf(request);
  web.searchParams.set('query', payload.query);
  if (payload.variables) web.searchParams.set('variables', JSON.stringify(payload.variables));
  if (payload.operationName) web.searchParams.set('operationName', payload.operationName);
  return web.href;
}

const compact = (value) => { try { return JSON.stringify(value); } catch { return String(value); } };

async function openWebSocketSubscription({ url, headers, connectionParams, policy, signal, limits: limitInput, timeoutMs, ...request }) {
  const limits = resolveLimits(limitInput);
  const ws = await openWebSocket({ url, headers, policy, signal, limits, timeoutMs, subprotocols: [SUBPROTOCOL] });
  const queue = new AsyncQueue();
  let finished = false;
  let subscribed = false;
  let ackTimer = null;

  const end = (event) => { if (finished) return; finished = true; clearTimeout(ackTimer); queue.push({ type: 'close', ...event }); queue.end(); };
  const fail = (message, kind = 'protocol') => {
    if (finished) return;
    queue.push({ type: 'error', kind, message });
    end({ by: 'server', clean: false, reason: message });
    ws.close(1002, 'Protocol error');
  };
  const write = (message) => ws.send(JSON.stringify(message)).catch(() => {});

  const onMessage = (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch {
      if (event.truncated) { queue.push({ type: 'message', event: 'next', data: event.data, size: event.size, truncated: true }); return; }
      fail('The server sent something that is not JSON.'); return;
    }
    switch (message && message.type) {
      case 'connection_ack':
        clearTimeout(ackTimer);
        if (!subscribed) { subscribed = true; write({ id: SUB_ID, type: 'subscribe', payload: payloadOf(request) }); }
        break;
      case 'next':
        queue.push({ type: 'message', event: 'next', data: compact(message.payload), size: event.size, ...(event.truncated ? { truncated: true } : {}) });
        break;
      case 'error':
        queue.push({ type: 'message', event: 'error', data: compact(message.payload), size: event.size });
        end({ by: 'server', clean: false, reason: 'The server reported errors for this subscription.' });
        ws.close(1000, 'Done');
        break;
      case 'complete':
        end({ by: 'server', clean: true });
        ws.close(1000, 'Done');
        break;
      case 'ping': write({ type: 'pong' }); break;
      case 'pong': break;
      default: fail(`The server sent an unexpected message${message && message.type ? ` (${String(message.type).slice(0, 40)})` : ''}.`);
    }
  };

  (async () => {
    try {
      for await (const event of ws.events) {
        if (finished) continue;
        if (event.type === 'message') onMessage(event);
        else if (event.type === 'error') { queue.push(event); }
        else if (event.type === 'close') end({ by: event.by, clean: event.clean, code: event.code, reason: event.reason });
      }
    } catch (error) { if (!finished) { queue.push({ type: 'error', kind: 'network', message: error.message }); end({ by: 'server', clean: false, reason: error.message }); } }
    end({ by: 'server', clean: false });
  })();

  await write({ type: 'connection_init', ...(connectionParams && Object.keys(connectionParams).length ? { payload: connectionParams } : {}) });
  ackTimer = setTimeout(() => fail('The server did not accept the connection (no connection_ack).', 'handshake'), ACK_TIMEOUT_MS);
  ackTimer.unref?.();

  return {
    info: { ...ws.info, protocol: 'subscription', transport: 'websocket' },
    events: queue,
    async send() { throw new Error('A subscription only receives; there is nothing to send.'); },
    stop() { if (!finished) { write({ id: SUB_ID, type: 'complete' }); end({ by: 'user', clean: true }); ws.stop(); } },
    close() { this.stop(); },
  };
}

async function openSseSubscription({ url, headers, policy, signal, limits: limitInput, timeoutMs, ...request }) {
  const limits = resolveLimits(limitInput);
  const sse = await openSse({ url: sseAddress(url, request), headers, policy, signal, limits, timeoutMs });
  const queue = new AsyncQueue();
  let finished = false;
  const end = (event) => { if (finished) return; finished = true; queue.push({ type: 'close', ...event }); queue.end(); };

  (async () => {
    try {
      for await (const event of sse.events) {
        if (finished) continue;
        if (event.type === 'message') {
          if (event.event === 'complete') { end({ by: 'server', clean: true }); sse.stop(); continue; }
          if (event.event === 'next') queue.push({ type: 'message', event: 'next', data: event.data, size: event.size, ...(event.truncated ? { truncated: true } : {}) });
          else if (event.event === 'error') { queue.push({ type: 'message', event: 'error', data: event.data, size: event.size }); end({ by: 'server', clean: false, reason: 'The server reported errors for this subscription.' }); sse.stop(); }
          // Other event names (such as keep-alive comments) carry nothing to show.
        } else if (event.type === 'error') queue.push(event);
        else if (event.type === 'close') end({ by: event.by, clean: event.clean });
      }
    } catch (error) { if (!finished) { queue.push({ type: 'error', kind: 'network', message: error.message }); end({ by: 'server', clean: false, reason: error.message }); } }
    end({ by: 'server', clean: false });
  })();

  return {
    info: { ...sse.info, protocol: 'subscription', transport: 'sse' },
    events: queue,
    async send() { throw new Error('A subscription only receives; there is nothing to send.'); },
    stop() { if (!finished) { end({ by: 'user', clean: true }); sse.stop(); } },
    close() { this.stop(); },
  };
}

/** @param {{ transport: 'websocket'|'sse', url: string, query: string, variables?: object, operationName?: string, connectionParams?: object, headers?: object, policy?: object, signal?: AbortSignal, limits?: object }} options */
function openSubscription(options) {
  return options.transport === 'sse' ? openSseSubscription(options) : openWebSocketSubscription(options);
}

module.exports = { openSubscription, sseAddress, payloadOf, SUBPROTOCOL };
