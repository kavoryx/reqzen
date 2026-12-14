const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { send } = require('../../lib/httpRun');

function hangingServer(t) {
  const server = http.createServer(() => { /* never answers */ });
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

test('aborting the signal stops a request that the server never answers', async (t) => {
  const port = await hangingServer(t);
  const controller = new AbortController();
  const pending = send({ method: 'POST', url: `http://127.0.0.1:${port}/graphql`, headers: {}, body: '{}', policy: null, signal: controller.signal });
  setTimeout(() => controller.abort(), 30);
  await assert.rejects(pending, (error) => error.cancelled === true && /cancelled/.test(error.message));
});

test('a signal that is already aborted never connects', async (t) => {
  const port = await hangingServer(t);
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(send({ method: 'POST', url: `http://127.0.0.1:${port}/graphql`, headers: {}, body: '{}', policy: null, signal: controller.signal }), (error) => error.cancelled === true);
});
