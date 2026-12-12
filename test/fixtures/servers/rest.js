// A small REST API on loopback. Fake data only. Matches the routes of test/fixtures/scan-sample.
const http = require('http');
const { listen, runStandalone } = require('./_start');

const ITEMS = [
  { id: 'item-1', name: 'Fixture widget', category: 'tools' },
  { id: 'item-2', name: 'Fixture gadget', category: 'toys' },
];

function start() {
  const requests = [];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      requests.push({ method: req.method, path: url.pathname, query: url.search, headers: req.headers, body });
      const json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
      if (url.pathname === '/gateway/health') { res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'sid=FAKE-FIXTURE-COOKIE; Path=/; HttpOnly' }); return res.end(JSON.stringify({ status: 'ok' })); }
      if (url.pathname === '/shop/v1/items' && req.method === 'GET') return json(200, { items: ITEMS, page: 0 });
      if (url.pathname === '/shop/v1/items' && req.method === 'POST') return json(201, { id: 'item-new', ...(body ? JSON.parse(body) : {}) });
      const one = /^\/shop\/v1\/items\/([^/]+)$/.exec(url.pathname);
      if (one && req.method === 'GET') { const item = ITEMS.find((i) => i.id === one[1]); return item ? json(200, item) : json(404, { error: 'not found' }); }
      if (one && req.method === 'DELETE') { res.writeHead(204); return res.end(); }
      return json(404, { error: 'unknown route' });
    });
  });
  return listen(server).then((r) => ({ ...r, requests }));
}

module.exports = { start, ITEMS };
if (require.main === module) runStandalone(start);
