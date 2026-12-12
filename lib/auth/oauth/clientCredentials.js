'use strict';

// Client credentials grant: the app signs in as itself. No browser, no refresh token; a new token is fetched when needed.

const { postForm, readTokenResponse, OAuthError } = require('./tokenEndpoint');
const { validUrl } = require('./codePkce');

/** config: { tokenUrl, clientId, clientSecret, clientAuth?, scopes? } */
async function runClientCredentials(config, { send, now = Date.now, signal } = {}) {
  validUrl(config.tokenUrl, 'token');
  if (!config.clientId || !config.clientSecret) throw new OAuthError('A client ID and a client secret are required.', 'bad_config');
  const json = await postForm({
    send, url: config.tokenUrl, signal,
    client: { id: config.clientId, secret: config.clientSecret, auth: config.clientAuth },
    params: { grant_type: 'client_credentials', scope: (config.scopes || []).join(' ') },
  });
  return readTokenResponse(json, now());
}

module.exports = { runClientCredentials };
