'use strict';

// Device authorization grant (RFC 8628): show a short code, the user approves on another device, we poll.

const { postForm, readTokenResponse, OAuthError, cleanText } = require('./tokenEndpoint');
const { validUrl } = require('./codePkce');

const GRANT = 'urn:ietf:params:oauth:grant-type:device_code';
const MIN_INTERVAL_S = 1;
const DEFAULT_INTERVAL_S = 5;
const MAX_INTERVAL_S = 30;
const MAX_WAIT_S = 15 * 60;

const defaultSleep = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  if (signal) signal.addEventListener('abort', () => { clearTimeout(timer); reject(new OAuthError('The sign-in was cancelled.', 'cancelled')); }, { once: true });
});

/**
 * config: { deviceUrl, tokenUrl, clientId, clientSecret?, clientAuth?, scopes? }
 * deps: { send, onCode({ userCode, verificationUri, verificationUriComplete, expiresInSeconds }), sleep?, now?, signal? }
 */
async function runDeviceFlow(config, { send, onCode, sleep = defaultSleep, now = Date.now, signal } = {}) {
  validUrl(config.deviceUrl, 'device');
  validUrl(config.tokenUrl, 'token');
  if (!config.clientId) throw new OAuthError('A client ID is required.', 'bad_config');
  const client = { id: config.clientId, secret: config.clientSecret, auth: config.clientAuth };
  const started = await postForm({ send, url: config.deviceUrl, client, signal, params: { scope: (config.scopes || []).join(' ') } });
  const deviceCode = typeof started.device_code === 'string' ? started.device_code : '';
  const userCode = cleanText(started.user_code, 40);
  const verificationUri = cleanText(started.verification_uri || started.verification_url, 500);
  if (!deviceCode || !userCode || !verificationUri) throw new OAuthError('The authorisation server did not return a device code.', 'bad_response');
  let interval = Math.min(MAX_INTERVAL_S, Math.max(MIN_INTERVAL_S, Number(started.interval) || DEFAULT_INTERVAL_S));
  const lifetime = Math.min(MAX_WAIT_S, Number(started.expires_in) > 0 ? Number(started.expires_in) : 600);
  const deadline = now() + lifetime * 1000;
  if (onCode) onCode({ userCode, verificationUri, verificationUriComplete: cleanText(started.verification_uri_complete, 800), expiresInSeconds: lifetime });
  for (;;) {
    await sleep(interval * 1000, signal);
    if (signal && signal.aborted) throw new OAuthError('The sign-in was cancelled.', 'cancelled');
    if (now() > deadline) throw new OAuthError('The code expired before it was approved. Start again.', 'expired_token');
    try {
      const json = await postForm({ send, url: config.tokenUrl, client, signal, params: { grant_type: GRANT, device_code: deviceCode } });
      return readTokenResponse(json, now());
    } catch (error) {
      if (!(error instanceof OAuthError)) throw error;
      if (error.code === 'authorization_pending') continue;
      if (error.code === 'slow_down') { interval = Math.min(MAX_INTERVAL_S, interval + 5); continue; }
      if (error.code === 'expired_token') throw new OAuthError('The code expired before it was approved. Start again.', 'expired_token');
      if (error.code === 'access_denied') throw new OAuthError('The sign-in was declined.', 'access_denied');
      throw error;
    }
  }
}

module.exports = { runDeviceFlow, GRANT };
