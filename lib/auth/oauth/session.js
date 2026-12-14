'use strict';

// Keeps OAuth sign-ins for token types: gets a token (signing in only when it has to), refreshes it before it runs out,
// and keeps the refresh token in the secrets store. Access tokens stay in memory only.
// One sign-in at a time per token type and environment, so two sends never open two browser windows.

const { runCodeFlow } = require('./codePkce');
const { runDeviceFlow } = require('./deviceCode');
const { runClientCredentials } = require('./clientCredentials');
const { needsRefresh, refreshAccessToken } = require('./refresh');
const { OAuthError } = require('./tokenEndpoint');
const { insecureEndpoints } = require('./config');

const refExtra = (value) => String(value).replace(/[^A-Za-z0-9:_.-]/g, '_').slice(0, 80);

function createOAuthSessions({ secrets, send, openExternal, now = () => Date.now(), onPrompt = () => {} }) {
  const memory = new Map();    // key -> { accessToken, expiresAt }
  const inFlight = new Map();  // key -> Promise
  const controllers = new Map(); // key -> AbortController

  const key = (typeId, environmentId) => `${typeId}|${environmentId || ''}`;
  const refreshRef = (typeId, environmentId) => `oauth:refresh:${refExtra(typeId)}:${refExtra(environmentId || 'none')}`;

  async function acquire(type, environmentId, k, signal, emit, interactive) {
    const config = type.oauth;
    const deps = { send, now, signal };
    const stored = memory.get(k);
    if (stored && stored.accessToken && !needsRefresh(stored.expiresAt, now())) return { ...stored, how: 'cached' };
    const ref = refreshRef(type.id, environmentId);
    const refreshToken = config.flow === 'client_credentials' ? '' : secrets.get(ref);
    let token = null; let how = 'signed-in';
    if (refreshToken) {
      try { token = await refreshAccessToken(config, refreshToken, deps); how = 'refreshed'; } catch (error) {
        if (error instanceof OAuthError && error.code === 'cancelled') throw error;
        // A refresh token the server no longer accepts is dropped, and the user signs in again.
        if (error instanceof OAuthError && ['invalid_grant', 'invalid_client'].includes(error.code)) secrets.delete(ref);
        else throw error;
      }
    }
    if (!token) {
      // A send never opens a browser by itself: when the sign-in has lapsed the user is asked to generate a token again.
      if (!interactive && config.flow !== 'client_credentials') throw new OAuthError('Your sign-in has expired. Generate a new token.', 'sign_in_required');
      if (config.flow === 'code') token = await runCodeFlow(config, { ...deps, openExternal, onReady: (info) => emit({ kind: 'redirect', ...info }) });
      else if (config.flow === 'device') token = await runDeviceFlow(config, { ...deps, onCode: (info) => emit({ kind: 'device', ...info }) });
      else token = await runClientCredentials(config, deps);
    }
    if (token.refreshToken && config.flow !== 'client_credentials') secrets.set(ref, token.refreshToken);
    const entry = { accessToken: token.accessToken, expiresAt: token.expiresAt };
    memory.set(k, entry);
    return { ...entry, how };
  }

  return {
    insecure: (type) => insecureEndpoints(type.oauth),
    /** Resolves { token, expiresAt, how } where `how` is cached, refreshed or signed-in. Throws OAuthError. */
    getToken({ type, environmentId, emit = onPrompt, interactive = true }) {
      if (!type || type.mode !== 'oauth' || !type.oauth) throw new OAuthError('This token type is not an OAuth sign-in.', 'bad_config');
      const k = key(type.id, environmentId);
      if (inFlight.has(k)) return inFlight.get(k).then((r) => ({ ...r }));
      const controller = new AbortController();
      controllers.set(k, controller);
      const promise = acquire(type, environmentId, k, controller.signal, emit, interactive)
        .then((r) => ({ token: r.accessToken, expiresAt: r.expiresAt, how: r.how }))
        .finally(() => { inFlight.delete(k); controllers.delete(k); emit({ kind: 'done' }); });
      inFlight.set(k, promise);
      return promise;
    },
    cancel(typeId, environmentId) {
      const controller = controllers.get(key(typeId, environmentId));
      if (!controller) return false;
      controller.abort();
      return true;
    },
    status(typeId, environmentId) {
      const entry = memory.get(key(typeId, environmentId));
      return {
        signedIn: Boolean(entry && entry.accessToken) || Boolean(secrets.get(refreshRef(typeId, environmentId))),
        hasRefreshToken: Boolean(secrets.get(refreshRef(typeId, environmentId))),
        expiresAt: entry ? entry.expiresAt : 0,
        pending: inFlight.has(key(typeId, environmentId)),
      };
    },
    /** Forgets the sign-in for this type and environment (or every environment when none is given). */
    disconnect(typeId, environmentId) {
      const prefix = `${typeId}|`;
      for (const k of [...memory.keys()]) if (k === key(typeId, environmentId) || (environmentId === undefined && k.startsWith(prefix))) memory.delete(k);
      if (environmentId !== undefined) secrets.delete(refreshRef(typeId, environmentId));
    },
    /** Removes everything held for a token type that was deleted. */
    forgetType(typeId, environmentIds = []) {
      this.disconnect(typeId);
      for (const id of [...environmentIds, undefined, '']) secrets.delete(refreshRef(typeId, id));
    },
  };
}

module.exports = { createOAuthSessions };
