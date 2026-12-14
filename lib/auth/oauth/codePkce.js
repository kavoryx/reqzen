'use strict';

// Authorization code with PKCE, through the system browser (RFC 6749 + RFC 7636 + RFC 8252).
// The app shows the redirect address, opens the browser, waits for one callback on 127.0.0.1, then exchanges the code.

const pkce = require('./pkce');
const { startLoopback } = require('./loopback');
const { postForm, readTokenResponse, OAuthError } = require('./tokenEndpoint');

const DEFAULT_TIMEOUT_MS = 120000;

function validUrl(value, label) {
  let url;
  try { url = new URL(value); } catch { throw new OAuthError(`The ${label} address is not valid.`, 'bad_config'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new OAuthError(`The ${label} address must start with http or https.`, 'bad_config');
  return url;
}

/**
 * config: { authorizeUrl, tokenUrl, clientId, clientSecret?, clientAuth?, scopes?: string[], extraParams? }
 * deps: { send, openExternal(url), onReady?({ redirectUri, authorizeHost }), now?, timeoutMs?, signal? }
 */
async function runCodeFlow(config, { send, openExternal, onReady, now = Date.now, timeoutMs = DEFAULT_TIMEOUT_MS, signal } = {}) {
  const authorize = validUrl(config.authorizeUrl, 'authorise');
  validUrl(config.tokenUrl, 'token');
  if (!config.clientId) throw new OAuthError('A client ID is required.', 'bad_config');
  const verifier = pkce.generateVerifier();
  const state = pkce.generateState();
  const listener = startLoopback({ state, timeoutMs });
  const onAbort = () => listener.cancel();
  if (signal) { if (signal.aborted) listener.cancel(); else signal.addEventListener('abort', onAbort, { once: true }); }
  try {
    await listener.ready;
    const redirectUri = listener.redirectUri;
    authorize.searchParams.set('response_type', 'code');
    authorize.searchParams.set('client_id', config.clientId);
    authorize.searchParams.set('redirect_uri', redirectUri);
    authorize.searchParams.set('state', state);
    authorize.searchParams.set('code_challenge', pkce.challengeFor(verifier));
    authorize.searchParams.set('code_challenge_method', 'S256');
    if (config.scopes && config.scopes.length) authorize.searchParams.set('scope', config.scopes.join(' '));
    for (const [key, value] of Object.entries(config.extraParams || {})) if (!authorize.searchParams.has(key)) authorize.searchParams.set(key, String(value));
    if (onReady) onReady({ redirectUri, authorizeHost: authorize.host });
    await openExternal(authorize.toString());
    const { code } = await listener.result;
    const json = await postForm({
      send, url: config.tokenUrl, signal,
      client: { id: config.clientId, secret: config.clientSecret, auth: config.clientAuth },
      params: { grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier },
    });
    return readTokenResponse(json, now());
  } finally {
    listener.close();
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

module.exports = { runCodeFlow, validUrl };
