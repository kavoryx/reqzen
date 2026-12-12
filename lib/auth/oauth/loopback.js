'use strict';

// The one-shot listener that receives the browser's redirect (RFC 8252, SEC-N23).
// It binds to 127.0.0.1 on a random port, accepts exactly one valid callback, and closes. A callback with a missing or
// wrong `state` ends the sign-in (fail closed). Nothing from the request is put into the page it answers with.

const http = require('node:http');
const { sameSecret } = require('./pkce');
const { OAuthError, cleanText } = require('./tokenEndpoint');

const PAGE = (title, text) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;margin:3rem auto;max-width:32rem"><h1 style="font-size:1.2rem">${title}</h1><p>${text}</p></body>`;

/**
 * Starts listening. Returns { redirectUri, port, result, close }.
 * `result` resolves with { code } and rejects with an OAuthError (state mismatch, provider error, timeout, cancelled).
 */
function startLoopback({ state, path = '/callback', timeoutMs = 120000 } = {}) {
  if (!state) throw new Error('A state value is required.');
  let finish; let fail;
  const result = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
  result.catch(() => undefined); // the caller handles it; this stops an unhandled-rejection warning when it closes first
  let settled = false;
  let server;
  let timer;
  const done = (action) => {
    if (settled) return false;
    settled = true;
    clearTimeout(timer);
    action();
    // Close after the answer has gone out, then drop any connection that is still open.
    setImmediate(() => { try { server.close(); server.closeAllConnections?.(); } catch { /* already closed */ } });
    return true;
  };
  server = http.createServer((req, res) => {
    const host = req.headers.host || '';
    const port = server.address() && server.address().port;
    const reply = (status, title, text) => { res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' }); res.end(PAGE(title, text)); };
    // Only a plain GET to the callback path, addressed to 127.0.0.1 (this blocks DNS-rebinding style requests).
    let url;
    try { url = new URL(req.url, `http://${host}`); } catch { return reply(400, 'Not accepted', 'This request was not understood.'); }
    if (req.method !== 'GET' || url.pathname !== path || host !== `127.0.0.1:${port}`) return reply(404, 'Not found', 'Nothing is here.');
    if (settled) return reply(410, 'Already used', 'This sign-in link has already been used.');
    const given = url.searchParams.get('state');
    if (!given || !sameSecret(given, state)) {
      done(() => fail(new OAuthError('The sign-in answer did not match this attempt, so it was ignored. Try again.', 'state_mismatch')));
      return reply(400, 'Sign-in stopped', 'The answer did not match this sign-in attempt. Return to Reqzen and try again.');
    }
    const providerError = url.searchParams.get('error');
    if (providerError) {
      done(() => fail(new OAuthError(`The provider did not allow the sign-in: ${cleanText(providerError, 60)}${url.searchParams.get('error_description') ? ` (${cleanText(url.searchParams.get('error_description'))})` : ''}.`, cleanText(providerError, 60) || 'access_denied')));
      return reply(200, 'Sign-in not completed', 'You can close this window and return to Reqzen.');
    }
    const code = url.searchParams.get('code');
    if (!code || code.length > 2000) {
      done(() => fail(new OAuthError('The provider answered without a code.', 'bad_response')));
      return reply(400, 'Sign-in stopped', 'The answer had no code. Return to Reqzen and try again.');
    }
    done(() => finish({ code }));
    return reply(200, 'You are signed in', 'You can close this window and return to Reqzen.');
  });
  const ready = new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const handle = {
    result,
    ready,
    get port() { return server.address() && server.address().port; },
    get redirectUri() { return `http://127.0.0.1:${server.address().port}${path}`; },
    cancel() { done(() => fail(new OAuthError('The sign-in was cancelled.', 'cancelled'))); },
    close() { done(() => fail(new OAuthError('The sign-in was closed.', 'cancelled'))); },
    get closed() { return settled; },
  };
  timer = setTimeout(() => done(() => fail(new OAuthError('The sign-in was not completed in time. Try again.', 'timeout'))), timeoutMs);
  timer.unref?.();
  return handle;
}

module.exports = { startLoopback };
