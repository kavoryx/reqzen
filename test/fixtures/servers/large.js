// Answers with a body larger than the app's 2 MB response limit (3 MB by default, or ?bytes=N).
const http = require('http');
const { listen, runStandalone } = require('./_start');

function start() {
  const server = http.createServer((req, res) => {
    let bytes = Number(new URL(req.url, 'http://x').searchParams.get('bytes')) || 3 * 1024 * 1024;
    if (!Number.isSafeInteger(bytes)) { res.writeHead(400); res.end('Invalid byte count'); return; }
    if (bytes < 1) bytes = 1;
    if (bytes > 20 * 1024 * 1024) bytes = 20 * 1024 * 1024;
    res.writeHead(200, { 'content-type': 'text/plain', 'content-length': bytes });
    res.end(Buffer.alloc(bytes, 'a'));
  });
  return listen(server);
}

module.exports = { start };
if (require.main === module) runStandalone(start);
