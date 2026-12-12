// Shared helper for the fixture servers: bind to 127.0.0.1 on a free port, print it when run directly.
function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    resolve({
      port,
      url: `http://127.0.0.1:${port}`,
      close: () => new Promise((done) => { server.closeAllConnections?.(); server.close(done); }),
    });
  }));
}

/** Runs a fixture as a stand-alone process: prints {"port":N} on one line and stays up until killed. */
async function runStandalone(start) {
  const running = await start();
  process.stdout.write(`${JSON.stringify({ port: running.port })}\n`);
  const stop = () => running.close().then(() => process.exit(0));
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}

module.exports = { listen, runStandalone };
