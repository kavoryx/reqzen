'use strict';

// Refreshing a token before it runs out (RFC 6749 section 6).

const { postForm, readTokenResponse, OAuthError } = require('./tokenEndpoint');
const { validUrl } = require('./codePkce');

const REFRESH_SKEW_MS = 60 * 1000;

/** True when the token is missing an expiry (never refreshed early), or expires within the next minute. */
function needsRefresh(expiresAt, now = Date.now(), skewMs = REFRESH_SKEW_MS) {
  return Number(expiresAt) > 0 && Number(expiresAt) - now <= skewMs;
}

/** config: { tokenUrl, clientId, clientSecret?, clientAuth?, scopes? }. The provider may rotate the refresh token. */
async function refreshAccessToken(config, refreshToken, { send, now = Date.now, signal } = {}) {
  validUrl(config.tokenUrl, 'token');
  if (!refreshToken) throw new OAuthError('There is no refresh token. Sign in again.', 'no_refresh_token');
  const json = await postForm({
    send, url: config.tokenUrl, signal,
    client: { id: config.clientId, secret: config.clientSecret, auth: config.clientAuth },
    params: { grant_type: 'refresh_token', refresh_token: refreshToken },
  });
  const token = readTokenResponse(json, now());
  return { ...token, refreshToken: token.refreshToken || refreshToken };
}

module.exports = { needsRefresh, refreshAccessToken, REFRESH_SKEW_MS };
