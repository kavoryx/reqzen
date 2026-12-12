// A tiny GraphQL endpoint that answers HTTP 200 for everything, as real servers do. Fake data only.
const http = require('http');
const { listen, runStandalone } = require('./_start');

function start() {
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      const send = (value) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
      if (new URL(req.url, 'http://x').pathname !== '/graphql' || req.method !== 'POST') { res.writeHead(404); return res.end(); }
      let query = '';
      try { query = String(JSON.parse(body).query || ''); } catch { /* not JSON */ }
      if (/partial/.test(query)) return send({ data: { good: 'ok', bad: null }, errors: [{ message: 'The field "bad" failed.' }] });
      if (/failing/.test(query)) return send({ errors: [{ message: 'Something went wrong.' }] });
      return send({ data: { hello: 'world' } });
    });
  });
  return listen(server);
}

module.exports = { start };
if (require.main === module) runStandalone(start);
