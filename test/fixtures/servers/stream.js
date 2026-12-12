// WebSocket and SSE fixtures on loopback. Fake data only. Covers the awkward cases: slow, failing, oversized, abruptly closing.
const http = require('http');
const { listen, runStandalone } = require('./_start');
const { OPCODES, acceptKey, encodeFrame, closePayload, FrameParser } = require('../../../lib/ws/frames');

function start() {
  const requests = [];     // every HTTP request and upgrade, in order
  const received = [];     // every WebSocket message the server got: { path, text }
  const timers = new Set();
  const sockets = new Set();
  const every = (ms, fn) => { const t = setInterval(fn, ms); timers.add(t); return t; };

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    requests.push({ kind: 'http', path: url.pathname, query: url.search, headers: req.headers });
    const sse = () => res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    if (url.pathname === '/sse/events') { sse(); res.write(': hello\n\nid: 1\nevent: tick\ndata: one\n\nid: 2\ndata: two\ndata: lines\n\n'); return res.end(); }
    if (url.pathname === '/sse/slow') { sse(); let n = 0; const t = every(40, () => { n += 1; res.write(`id: ${n}\ndata: tick ${n}\n\n`); }); res.on('close', () => clearInterval(t)); return undefined; }
    if (url.pathname === '/sse/drop') {
      sse();
      const last = Number(req.headers['last-event-id'] || 0);
      if (last >= 1) { res.write(`id: ${last + 1}\ndata: resumed after ${last}\n\n`); return res.end(); }
      res.write('retry: 1000\nid: 1\ndata: before the drop\n\n');
      return setTimeout(() => res.socket.destroy(), 30);
    }
    if (url.pathname === '/sse/big') { sse(); return res.end(`data: ${'x'.repeat(3 * 1024 * 1024)}\n\n`); }
    if (url.pathname === '/sse/burst') { sse(); res.write(Array.from({ length: 300 }, (_, i) => `id: ${i + 1}\ndata: m${i + 1}\n\n`).join('')); return res.end(); }
    if (url.pathname === '/sse/notstream') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end('{"ok":true}'); }
    if (url.pathname === '/sse/forbidden') { res.writeHead(403); return res.end('no'); }
    res.writeHead(404); return res.end();
  });

  server.on('upgrade', (req, socket) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    requests.push({ kind: 'upgrade', path: url.pathname, query: url.search, headers: req.headers });
    if (url.pathname === '/ws/reject') { socket.end('HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\n\r\n'); return; }
    const key = req.headers['sec-websocket-key'];
    const accept = url.pathname === '/ws/badkey' ? 'AAAAAAAAAAAAAAAAAAAAAAAAAAA=' : acceptKey(key);
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    sockets.add(socket); socket.on('close', () => sockets.delete(socket)); socket.on('error', () => {});
    const parser = new FrameParser({ maxFrameBytes: 32 * 1024 * 1024 });
    const send = (opcode, payload) => { if (!socket.destroyed) socket.write(encodeFrame({ opcode, payload })); };
    const text = (value) => send(OPCODES.text, Buffer.from(value));
    if (url.pathname === '/ws/slow') { let n = 0; const t = every(40, () => { n += 1; text(`tick ${n}`); }); socket.on('close', () => clearInterval(t)); }
    if (url.pathname === '/ws/big') send(OPCODES.text, Buffer.alloc(3 * 1024 * 1024, 0x61));
    if (url.pathname === '/ws/burst') for (let i = 1; i <= 300; i += 1) text(`m${i}`);
    if (url.pathname === '/ws/abrupt') { text('before the drop'); setTimeout(() => socket.destroy(), 30); }
    if (url.pathname === '/ws/ping') send(OPCODES.ping, Buffer.from('are-you-there'));
    if (url.pathname === '/ws/fragmented') { socket.write(encodeFrame({ opcode: OPCODES.text, payload: Buffer.from('frag'), fin: false })); socket.write(encodeFrame({ opcode: OPCODES.continuation, payload: Buffer.from('mented') })); }
    if (url.pathname === '/ws/hello') text('hello from the server');
    socket.on('data', (chunk) => {
      let frames;
      try { frames = parser.push(chunk); } catch { socket.destroy(); return; }
      for (const frame of frames) {
        if (frame.opcode === OPCODES.close) { send(OPCODES.close, frame.payload.subarray(0, 2)); socket.end(); return; }
        if (frame.opcode === OPCODES.pong) { received.push({ path: url.pathname, pong: frame.payload.toString() }); continue; }
        if (frame.opcode === OPCODES.ping) { send(OPCODES.pong, frame.payload); continue; }
        const body = frame.payload.toString('utf8');
        received.push({ path: url.pathname, text: body, binary: frame.opcode === OPCODES.binary });
        if (url.pathname === '/ws/echo') send(frame.opcode, frame.payload);
        if (url.pathname === '/ws/closer' && body === 'bye') { send(OPCODES.close, closePayload(1000, 'bye')); }
      }
    });
  });

  return listen(server).then((r) => ({
    ...r, requests, received,
    close: () => { timers.forEach(clearInterval); sockets.forEach((s) => s.destroy()); return r.close(); },
  }));
}

module.exports = { start };
if (require.main === module) runStandalone(start);
