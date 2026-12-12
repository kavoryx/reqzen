// Always fails: /status/NNN answers with that status; /reset drops the connection; anything else is 500.
const http = require('http');
const { listen, runStandalone } = require('./_start');

function start() {
  const server = http.createServer((req, res) => {
    const path = new URL(req.url, 'http://x').pathname;
    if (path === '/reset') { req.socket.destroy(); return; }
    const m = /^\/status\/(\d{3})$/.exec(path);
    res.writeHead(m ? Number(m[1]) : 500, { 'content-type': 'application/json' });
    res.end('{"error":"failing fixture"}');
  });
  return listen(server);
}

module.exports = { start };
if (require.main === module) runStandalone(start);
