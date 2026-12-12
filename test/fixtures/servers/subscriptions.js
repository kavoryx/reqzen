// A GraphQL subscription server on loopback (graphql-transport-ws and graphql-sse). Fake data only.
// The document picks the behaviour: `counter` sends three results then completes, `ticks` runs until stopped, `broken` answers with errors.
const http = require('http');
const { listen, runStandalone } = require('./_start');
const { OPCODES, acceptKey, encodeFrame, closePayload, FrameParser } = require('../../../lib/ws/frames');

const SECRET = 'FAKE-STREAM-TOKEN';

function start() {
  const requests = [];      // every HTTP request and upgrade
  const subscribed = [];    // every subscribe the server accepted: { transport, path, payload, params }
  const stopped = [];       // ids the client completed
  const timers = new Set();
  const sockets = new Set();
  const every = (ms, fn) => { const t = setInterval(fn, ms); timers.add(t); return t; };
  const scenario = (query) => (/\bbroken\b/.test(query) ? 'broken' : /\bticks\b/.test(query) ? 'ticks' : 'counter');

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    requests.push({ kind: 'http', path: url.pathname, query: url.search, headers: req.headers });
    if (url.pathname !== '/graphql/stream') { res.writeHead(404); return res.end(); }
    const query = url.searchParams.get('query') || '';
    if (!query) { res.writeHead(400); return res.end('missing query'); }
    subscribed.push({ transport: 'sse', path: url.pathname, payload: { query, variables: JSON.parse(url.searchParams.get('variables') || '{}'), operationName: url.searchParams.get('operationName') || undefined } });
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    res.write(': keep-alive\n\n');
    const next = (n) => res.write(`event: next\ndata: ${JSON.stringify({ data: { counter: n } })}\n\n`);
    const kind = scenario(query);
    if (kind === 'broken') { res.write(`event: error\ndata: ${JSON.stringify([{ message: 'Boom' }])}\n\n`); return res.end(); }
    let n = 0;
    const t = every(kind === 'ticks' ? 30 : 15, () => {
      n += 1; next(n);
      if (kind === 'counter' && n === 3) { clearInterval(t); res.write('event: complete\ndata:\n\n'); res.end(); }
    });
    res.on('close', () => { clearInterval(t); stopped.push('sse'); });
    return undefined;
  });

  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    requests.push({ kind: 'upgrade', path: url.pathname, query: url.search, headers: req.headers });
    const offered = String(req.headers['sec-websocket-protocol'] || '').split(',').map((s) => s.trim());
    const speak = url.pathname !== '/graphql/wrongproto' && offered.includes('graphql-transport-ws');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${acceptKey(req.headers['sec-websocket-key'])}\r\n${speak ? 'Sec-WebSocket-Protocol: graphql-transport-ws\r\n' : ''}\r\n`);
    sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {});
    const parser = new FrameParser({ maxFrameBytes: 32 * 1024 * 1024 });
    const send = (opcode, payload) => { if (!socket.destroyed) socket.write(encodeFrame({ opcode, payload })); };
    const json = (value) => send(OPCODES.text, Buffer.from(JSON.stringify(value)));
    let params = {};
    socket.on('data', (chunk) => {
      let frames;
      try { frames = parser.push(chunk); } catch { socket.destroy(); return; }
      for (const frame of frames) {
        if (frame.opcode === OPCODES.close) { send(OPCODES.close, frame.payload.subarray(0, 2)); socket.end(); return; }
        if (frame.opcode === OPCODES.ping) { send(OPCODES.pong, frame.payload); continue; }
        if (frame.opcode !== OPCODES.text) continue;
        const message = JSON.parse(frame.payload.toString('utf8'));
        if (message.type === 'connection_init') {
          params = message.payload || {};
          if (url.pathname === '/graphql/noack') return;
          if (url.pathname === '/graphql/auth' && params.token !== SECRET) { send(OPCODES.close, closePayload(4403, 'Forbidden')); socket.end(); return; }
          json({ type: 'connection_ack' });
          if (url.pathname === '/graphql/ping') json({ type: 'ping' });
        } else if (message.type === 'subscribe') {
          subscribed.push({ transport: 'websocket', path: url.pathname, payload: message.payload, params });
          const kind = scenario(message.payload.query);
          if (kind === 'broken') { json({ id: message.id, type: 'error', payload: [{ message: 'Boom' }] }); continue; }
          let n = 0;
          const t = every(kind === 'ticks' ? 30 : 15, () => {
            n += 1; json({ id: message.id, type: 'next', payload: { data: { counter: n } } });
            if (kind === 'counter' && n === 3) { clearInterval(t); json({ id: message.id, type: 'complete' }); }
          });
          socket.on('close', () => clearInterval(t));
          socket.once('stopSub', () => clearInterval(t));
        } else if (message.type === 'complete') {
          stopped.push(message.id); socket.emit('stopSub');
        } else if (message.type === 'pong') {
          requests.push({ kind: 'pong', path: url.pathname });
        }
      }
    });
  });

  return listen(server).then((r) => ({
    ...r, requests, subscribed, stopped, SECRET,
    close: () => { timers.forEach(clearInterval); sockets.forEach((s) => s.destroy()); return r.close(); },
  }));
}

module.exports = { start, SECRET };
if (require.main === module) runStandalone(start);
