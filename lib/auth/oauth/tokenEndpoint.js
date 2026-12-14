'use strict';

// One request to an authorisation server's token (or device) endpoint, and a careful reading of what comes back.
// `send` is the app's guarded sender: { method, url, headers, body, policy, signal } -> { status, headers, body }.
// Codes, tokens and secrets are never put into error messages.

const MAX_TOKEN_CHARS = 8000;
const TOKEN_TYPES = new Set(['bearer', '']);

class OAuthError extends Error {
  constructor(message, code) { super(message); this.name = 'OAuthError'; this.code = code || 'oauth_error'; }
}

function cleanText(value, max = 200) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function formBody(params) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  return search.toString();
}

function policyFor(url) {
  const origin = new URL(url).origin;
  return { origin, allowPrivate: true };
}

/**
 * POSTs a form to `url`. `client` is { id, secret, auth: 'body' | 'basic' }.
 * Returns the parsed JSON object on 2xx. An OAuth error body or a bad status throws OAuthError with a safe message.
 */
async function postForm({ send, url, params, client = {}, signal, policy }) {
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' };
  const fields = { ...params };
  if (client.id) {
    if (client.secret && client.auth === 'basic') headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(client.id)}:${encodeURIComponent(client.secret)}`).toString('base64')}`;
    else { fields.client_id = client.id; if (client.secret) fields.client_secret = client.secret; }
  }
  let res;
  try {
    res = await send({ method: 'POST', url, headers, body: formBody(fields), policy: policy || policyFor(url), signal });
  } catch (error) {
    if (error && (error.name === 'AbortError' || error.cancelled)) throw new OAuthError('The sign-in was cancelled.', 'cancelled');
    throw new OAuthError(`The authorisation server could not be reached. ${cleanText(error && error.message, 120)}`.trim(), 'network');
  }
  let json = null;
  try { json = JSON.parse(String(res.body || '')); } catch { json = null; }
  if (res.status >= 200 && res.status < 300) {
    if (!json || typeof json !== 'object' || Array.isArray(json)) throw new OAuthError('The authorisation server did not answer with JSON.', 'bad_response');
    return json;
  }
  const code = json && typeof json.error === 'string' ? cleanText(json.error, 60) : '';
  const detail = json && typeof json.error_description === 'string' ? cleanText(json.error_description) : '';
  const error = new OAuthError(code ? `The authorisation server refused the request: ${code}${detail ? ` (${detail})` : ''}.` : `The authorisation server answered HTTP ${res.status}.`, code || 'http_error');
  error.status = res.status;
  throw error;
}

/** Reads a token response. Returns { accessToken, refreshToken, expiresAt, scope, tokenType }. */
function readTokenResponse(json, now = Date.now()) {
  const accessToken = typeof json.access_token === 'string' ? json.access_token : '';
  if (!accessToken) throw new OAuthError('The authorisation server did not return an access token.', 'bad_response');
  if (accessToken.length > MAX_TOKEN_CHARS) throw new OAuthError('The access token is longer than 8,000 characters.', 'bad_response');
  const tokenType = cleanText(json.token_type, 20).toLowerCase();
  if (!TOKEN_TYPES.has(tokenType)) throw new OAuthError(`Only Bearer tokens are supported, but the server returned "${tokenType}".`, 'unsupported_token_type');
  const seconds = Number(json.expires_in);
  const refreshToken = typeof json.refresh_token === 'string' && json.refresh_token.length <= MAX_TOKEN_CHARS ? json.refresh_token : '';
  return {
    accessToken,
    refreshToken,
    expiresAt: Number.isFinite(seconds) && seconds > 0 ? now + Math.min(seconds, 31 * 24 * 3600) * 1000 : 0,
    scope: cleanText(json.scope, 500),
    tokenType: 'Bearer',
  };
}

module.exports = { postForm, readTokenResponse, formBody, OAuthError, cleanText, policyFor };
