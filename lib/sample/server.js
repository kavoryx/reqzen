'use strict';
// The sample workspace's mock API (step S41, doc 09, SEC-N17). REST and GraphQL on 127.0.0.1, random port.
//   - bound to the loopback address only, so other computers cannot connect;
//   - a client that is not on loopback is refused, as is a Host header that is not this server (DNS rebinding);
//   - a request that carries an Origin header (a web page in a browser) is refused, and no CORS headers are ever sent;
//   - fake data only, kept in memory, small bodies only, short timeouts.
const http = require('node:http');
const { createStore } = require('./store');
const { execute } = require('./graphql');

const MAX_BODY = 64 * 1024;
const ENVIRONMENTS = ['staging']; // a path prefix such as /staging/shop/v1/items answers as the "staging" environment

const isLoopback = (address) => {
  const a = String(address || '');
  return a === '::1' || /^127\./.test(a) || /^::ffff:127\./i.test(a);
};

function start({ host = '127.0.0.1' } = {}) {
  if (host !== '127.0.0.1' && host !== '::1' && host !== 'localhost') return Promise.reject(new Error('The sample server only listens on the loopback address.'));
  const store = createStore();
  const requests = [];
  let port = 0;

  const server = http.createServer((req, res) => {
    const finish = (status, body, headers = {}) => {
      const text = body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body);
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers });
      res.end(status === 204 ? undefined : text);
    };
    if (!isLoopback(req.socket.remoteAddress)) { res.writeHead(403); res.end(); req.socket.destroy(); return; }
    const hostHeader = String(req.headers.host || '');
    const hostName = hostHeader.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    if (!['127.0.0.1', 'localhost', '::1'].includes(hostName) || (/:\d+$/.test(hostHeader) && Number(hostHeader.split(':').pop()) !== port)) return finish(421, { error: 'This address is not served.' });
    if (req.headers.origin !== undefined) return finish(403, { error: 'Requests from web pages are not accepted.' });

    const chunks = []; let size = 0; let tooLarge = false;
    req.on('data', (chunk) => { size += chunk.length; if (size > MAX_BODY) { tooLarge = true; chunks.length = 0; } else if (!tooLarge) chunks.push(chunk); });
    req.on('error', () => undefined);
    req.on('end', () => {
      if (tooLarge) return finish(413, { error: 'The request body is too large for the sample.' });
      let url;
      try { url = new URL(req.url, 'http://127.0.0.1'); } catch { return finish(400, { error: 'Bad address.' }); }
      let pathname = url.pathname.replace(/\/+$/, '') || '/';
      let environment = 'local';
      for (const name of ENVIRONMENTS) { if (pathname === `/${name}` || pathname.startsWith(`/${name}/`)) { environment = name; pathname = pathname.slice(name.length + 1) || '/'; } }
      const reply = (status, body, headers = {}) => finish(status, body, { 'x-sample-environment': environment, ...headers });
      if (requests.length < 200) requests.push({ method: req.method, path: pathname, query: url.search, environment, at: Date.now() });

      const raw = Buffer.concat(chunks).toString('utf8');
      const hasBody = raw.trim().length > 0;
      let json;
      const parseBody = () => {
        if (!hasBody) return { value: {} };
        const type = String(req.headers['content-type'] || '').toLowerCase();
        if (!type.includes('application/json')) return { error: 'Send the body as application/json.' };
        try { return { value: JSON.parse(raw) }; } catch { return { error: 'The body is not valid JSON.' }; }
      };
      const allow = (...methods) => { if (methods.includes(req.method)) return true; reply(405, { error: `Method ${req.method} is not allowed here.`, allowed: methods }, { allow: methods.join(', ') }); return false; };
      const param = (v) => { try { return decodeURIComponent(v); } catch { return ''; } };
      const intParam = (name) => { const v = url.searchParams.get(name); return v === null || v === '' ? undefined : Number(v); };

      if (pathname === '/health') { if (!allow('GET')) return; return reply(200, { status: 'ok', service: 'shop-service', environment }); }

      if (pathname === '/graphql') {
        if (!allow('POST')) return;
        const body = parseBody();
        if (body.error || !body.value || typeof body.value !== 'object' || Array.isArray(body.value)) return reply(400, { errors: [{ message: body.error || 'The request must be a JSON object with a "query".' }] });
        if (typeof body.value.query !== 'string' || !body.value.query.trim()) return reply(400, { errors: [{ message: 'The request needs a "query" string.' }] });
        if (body.value.variables !== undefined && body.value.variables !== null && (typeof body.value.variables !== 'object' || Array.isArray(body.value.variables))) return reply(400, { errors: [{ message: '"variables" must be an object.' }] });
        // Like real servers, a GraphQL request that ran answers 200 even when it has errors in the body.
        return reply(200, execute(body.value.query, body.value.variables || {}, store));
      }

      if (pathname === '/shop/v1/items') {
        if (!allow('GET', 'POST')) return;
        if (req.method === 'GET') return reply(200, store.listItems({ category: url.searchParams.get('category') || undefined, page: intParam('page') }));
        const body = parseBody(); if (body.error) return reply(400, { error: body.error });
        if (!body.value || typeof body.value !== 'object' || Array.isArray(body.value)) return reply(400, { error: 'Send a JSON object.' });
        const made = store.createItem(body.value);
        return made.error ? reply(400, { error: made.error }) : reply(201, made.item);
      }
      let m = /^\/shop\/v1\/items\/([^/]+)$/.exec(pathname);
      if (m) {
        if (!allow('GET', 'DELETE')) return;
        const id = param(m[1]);
        if (req.method === 'DELETE') { const r = store.deleteItem(id); return r.notFound ? reply(404, { error: 'Item not found.', id: id.slice(0, 40) }) : reply(204); }
        const item = store.items.find((i) => i.id === id);
        return item ? reply(200, item) : reply(404, { error: 'Item not found.', id: id.slice(0, 40) });
      }
      if (pathname === '/shop/v1/orders') {
        if (!allow('GET', 'POST')) return;
        if (req.method === 'GET') return reply(200, store.listOrders({ status: url.searchParams.get('status') || undefined, page: intParam('page') }));
        const body = parseBody(); if (body.error) return reply(400, { error: body.error });
        if (!body.value || typeof body.value !== 'object' || Array.isArray(body.value)) return reply(400, { error: 'Send a JSON object.' });
        const made = store.createOrder(body.value);
        return made.error ? reply(made.notFound ? 404 : 400, { error: made.error }) : reply(201, made.order);
      }
      m = /^\/shop\/v1\/orders\/([^/]+)\/cancel$/.exec(pathname);
      if (m) {
        if (!allow('POST')) return;
        const done = store.cancelOrder(param(m[1]));
        return done.error ? reply(done.notFound ? 404 : 409, { error: done.error }) : reply(200, done.order);
      }
      m = /^\/shop\/v1\/orders\/([^/]+)$/.exec(pathname);
      if (m) {
        if (!allow('GET')) return;
        const order = store.orders.find((o) => o.id === param(m[1]));
        return order ? reply(200, order) : reply(404, { error: 'Order not found.', id: param(m[1]).slice(0, 40) });
      }
      return reply(404, { error: 'Unknown route.' });
    });
  });
  server.headersTimeout = 10_000; server.requestTimeout = 10_000; server.keepAliveTimeout = 2_000; server.maxHeadersCount = 50;

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, host === 'localhost' ? '127.0.0.1' : host, () => {
      port = server.address().port;
      resolve({
        server,
        port,
        host,
        url: `http://${host === '::1' ? '[::1]' : '127.0.0.1'}:${port}`,
        requests,
        close: () => new Promise((done) => { server.close(() => done()); server.closeAllConnections?.(); }),
      });
    });
  });
}

module.exports = { start, isLoopback, MAX_BODY, ENVIRONMENTS };
