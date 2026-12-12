'use strict';
// MCP server (step S43): JSON-RPC 2.0 for the Model Context Protocol tools subset, over two local transports.
//   - stdio: an assistant starts `scripts/reqzen-mcp.js`, which forwards each line to the running app over loopback (bridgeStdio)
//   - loopback HTTP: POST /mcp on 127.0.0.1 only, with `Authorization: Bearer <session secret>`
// Only initialize, ping, tools/list and tools/call are answered. There are no resources, prompts, sampling or file access.
// Requests from a browser (an Origin header), from another host, or with a Host other than loopback are refused (DNS rebinding, SEC-N02).
const http = require('node:http');

const PROTOCOL_VERSION = '2025-03-26';
const MAX_BODY = 256 * 1024;
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

const error = (id, code, message) => ({ jsonrpc: '2.0', id: id === undefined ? null : id, error: { code, message } });
const ok = (id, result) => ({ jsonrpc: '2.0', id, result });
const asText = (value) => [{ type: 'text', text: JSON.stringify(value) }];

function createMcpServer({ gateway, name = 'reqzen', version = '1' }) {
  /** One JSON-RPC message in, one response out (null for notifications). `secret` is whatever the transport authenticated with. */
  async function handle(message, secret) {
    if (!message || typeof message !== 'object' || Array.isArray(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return error(message && message.id, -32600, 'This is not a valid request.');
    const { id, method, params } = message;
    const isNotification = id === undefined;
    if (method === 'notifications/initialized' || method.startsWith('notifications/')) return null;
    if (!gateway.authenticate(secret)) return isNotification ? null : error(id, -32001, 'Not signed in. Use the secret shown in Reqzen.');
    switch (method) {
      case 'initialize': return ok(id, { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: { listChanged: false } }, serverInfo: { name, version }, instructions: 'Search and describe APIs freely. invoke only queues an action; the user approves it in Reqzen.' });
      case 'ping': return ok(id, {});
      case 'tools/list': return ok(id, { tools: gateway.toolDefinitions() });
      case 'tools/call': {
        const p = params && typeof params === 'object' ? params : {};
        if (typeof p.name !== 'string') return error(id, -32602, 'A tool name is needed.');
        const result = await gateway.call(secret, p.name, p.arguments);
        return ok(id, { content: asText(result), isError: result.ok === false });
      }
      default: return isNotification ? null : error(id, -32601, 'That method is not supported.');
    }
  }
  return { handle, PROTOCOL_VERSION };
}

const hostIsLoopback = (host) => /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(String(host || ''));

/** The loopback HTTP listener. Resolves to { port, url, close() }. Port 0 picks a free one. */
function startLoopback({ server, port = 0 }) {
  const listener = http.createServer((req, res) => {
    const send = (status, body) => { res.statusCode = status; res.setHeader('content-type', 'application/json'); res.setHeader('cache-control', 'no-store'); res.end(JSON.stringify(body)); };
    if (!LOOPBACK.has(req.socket.remoteAddress || '')) return send(403, error(null, -32001, 'Only this computer may connect.'));
    if (req.headers.origin) return send(403, error(null, -32001, 'Browsers may not connect.'));
    if (!hostIsLoopback(req.headers.host)) return send(403, error(null, -32001, 'Use the loopback address.'));
    if (req.method !== 'POST' || req.url !== '/mcp') return send(404, error(null, -32601, 'Not found.'));
    const header = String(req.headers.authorization || '');
    const secret = /^Bearer\s+(\S+)$/i.exec(header) ? /^Bearer\s+(\S+)$/i.exec(header)[1] : '';
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return; // more of the same body may already be on its way; answer once
      size += chunk.length;
      if (size > MAX_BODY) {
        tooLarge = true;
        res.setHeader('connection', 'close');
        send(413, error(null, -32600, 'Too large.'));
        res.once('finish', () => req.destroy()); // stop reading after the answer is out, so the client sees it
      } else chunks.push(chunk);
    });
    req.on('end', async () => {
      if (res.writableEnded) return;
      let message;
      try { message = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return send(400, error(null, -32700, 'Not valid JSON.')); }
      try {
        const reply = await server.handle(message, secret);
        if (reply === null) { res.statusCode = 202; return res.end(); }
        return send(secret ? 200 : 401, reply);
      } catch { return send(500, error(message && message.id, -32603, 'Something went wrong.')); }
    });
  });
  return new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(port, '127.0.0.1', () => {
      const actual = listener.address().port;
      resolve({ port: actual, url: `http://127.0.0.1:${actual}/mcp`, close: () => new Promise((done) => { listener.closeAllConnections?.(); listener.close(() => done()); }) });
    });
  });
}

/**
 * Bridges stdio to the loopback listener: one JSON message per line in, one per line out. `post(message)` sends it and returns the reply.
 * Used by scripts/reqzen-mcp.js; kept here so it can be tested without a process.
 */
function bridgeStdio({ input, output, post }) {
  let buffer = '';
  let pending = Promise.resolve();
  input.setEncoding('utf8');
  input.on('data', (chunk) => {
    buffer += chunk;
    let at;
    while ((at = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, at).trim();
      buffer = buffer.slice(at + 1);
      if (!line) continue;
      pending = pending.then(async () => {
        let message;
        try { message = JSON.parse(line); } catch { output.write(`${JSON.stringify(error(null, -32700, 'Not valid JSON.'))}\n`); return; }
        let reply;
        try { reply = await post(message); } catch { reply = error(message && message.id, -32000, 'Reqzen is not running or did not answer.'); }
        if (reply) output.write(`${JSON.stringify(reply)}\n`);
      });
    }
  });
  return { done: () => new Promise((resolve) => input.on('end', () => pending.then(resolve))) };
}

module.exports = { createMcpServer, startLoopback, bridgeStdio, PROTOCOL_VERSION, MAX_BODY };
