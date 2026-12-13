// Answers after a delay (default 1500 ms, or ?ms=N up to 60000). For timeout and loading-state tests.
const http = require('http');
const { listen, runStandalone } = require('./_start');

function start() {
  const server = http.createServer((req, res) => {
    let ms = Number(new URL(req.url, 'http://x').searchParams.get('ms')) || 1500;
    if (!Number.isSafeInteger(ms)) { res.writeHead(400); res.end('Invalid delay'); return; }
    if (ms < 0) ms = 0;
    if (ms > 60000) ms = 60000;
    const timer = setTimeout(() => { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"slow":true}'); }, ms);
    req.on('close', () => clearTimeout(timer));
  });
  return listen(server);
}

module.exports = { start };
if (require.main === module) runStandalone(start);
