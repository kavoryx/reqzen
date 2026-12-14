// A tiny HTTP proxy for tests: forwards plain HTTP and tunnels CONNECT. Records what it was asked.
const http = require('http');
const net = require('net');

function startProxy({ requireAuth = '' } = {}) {
  const seen = { forwarded: [], connects: [], headers: [] };
  const authorized = (headers) => !requireAuth || headers['proxy-authorization'] === `Basic ${Buffer.from(requireAuth).toString('base64')}`;
  const sockets = new Set();
  const track = (socket) => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); };
  const server = http.createServer((req, res) => {
    seen.headers.push(req.headers);
    if (!authorized(req.headers)) { res.writeHead(407); res.end(); return; }
    seen.forwarded.push(req.url);
    const target = new URL(req.url);
    const upstream = http.request({ hostname: target.hostname, port: target.port || 80, path: target.pathname + target.search, method: req.method, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode, r.headers);
      r.pipe(res);
    });
    req.pipe(upstream);
  });
  server.on('connect', (req, socket, head) => {
    track(socket);
    seen.headers.push(req.headers);
    if (!authorized(req.headers)) { socket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n'); return; }
    seen.connects.push(req.url);
    const [host, port] = req.url.split(':');
    const upstream = net.connect(Number(port), host, () => {
      track(upstream);
      socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.write(head);
      upstream.pipe(socket); socket.pipe(upstream);
    });
    upstream.on('error', () => socket.destroy());
    socket.on('error', () => upstream.destroy());
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ port: server.address().port, seen, close: () => new Promise((r) => { server.closeAllConnections?.(); for (const s of sockets) s.destroy(); server.close(r); }) })));
}

module.exports = { startProxy };
