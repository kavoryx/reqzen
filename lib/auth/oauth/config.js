'use strict';

// The settings of an OAuth token type, checked and cleaned. The client secret is carried here only in memory;
// the token type store keeps it in the secrets store.

const FLOWS = ['code', 'device', 'client_credentials'];
const CLIENT_AUTH = ['body', 'basic'];
const SCOPE = /^[\x21\x23-\x5B\x5D-\x7E]{1,100}$/;
const MAX_URL = 2000;
const MAX_SCOPES = 30;

function cleanUrl(value, label, problems, required) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) { if (required) problems.push(`Enter the ${label} address.`); return ''; }
  if (text.length > MAX_URL || /[\r\n]/.test(text)) { problems.push(`The ${label} address is not allowed.`); return ''; }
  try {
    const url = new URL(text);
    if (!['http:', 'https:'].includes(url.protocol)) problems.push(`The ${label} address must start with http or https.`);
    else if (url.username || url.password) problems.push(`The ${label} address must not contain a user name or password.`);
    else if (url.hash) problems.push(`The ${label} address must not contain a #.`);
    else return text;
  } catch { problems.push(`The ${label} address is not valid.`); }
  return '';
}

function cleanScopes(value) {
  const list = Array.isArray(value) ? value : String(value || '').split(/[\s,]+/);
  return [...new Set(list.map((s) => String(s).trim()).filter(Boolean))].slice(0, MAX_SCOPES);
}

/** Returns { problems, value }. `value` is what is kept; `clientSecret` is included when given. */
function validateOAuthConfig(input) {
  const src = input && typeof input === 'object' ? input : {};
  const problems = [];
  const flow = FLOWS.includes(src.flow) ? src.flow : 'code';
  const clientId = String(src.clientId || '').trim();
  if (!clientId) problems.push('Enter the client ID.');
  if (clientId.length > 200 || /[\r\n]/.test(clientId)) problems.push('The client ID is not allowed.');
  const clientSecret = typeof src.clientSecret === 'string' ? src.clientSecret : '';
  if (clientSecret.length > 2000 || /[\r\n]/.test(clientSecret)) problems.push('The client secret is not allowed.');
  if (flow === 'client_credentials' && !clientSecret) problems.push('Client credentials need a client secret.');
  const scopes = cleanScopes(src.scopes);
  for (const scope of scopes) if (!SCOPE.test(scope)) problems.push(`The scope "${scope.slice(0, 30)}" is not allowed.`);
  const value = {
    flow,
    authorizeUrl: cleanUrl(src.authorizeUrl, 'authorise', problems, flow === 'code'),
    tokenUrl: cleanUrl(src.tokenUrl, 'token', problems, true),
    deviceUrl: cleanUrl(src.deviceUrl, 'device', problems, flow === 'device'),
    clientId,
    clientAuth: CLIENT_AUTH.includes(src.clientAuth) ? src.clientAuth : 'body',
    scopes,
  };
  if (flow !== 'code') value.authorizeUrl = flow === 'code' ? value.authorizeUrl : '';
  if (flow !== 'device') value.deviceUrl = '';
  return { problems, value: { ...value, ...(clientSecret ? { clientSecret } : {}) } };
}

/** Plain-http endpoints that are not on this computer, when a client secret is in play. */
function insecureEndpoints(config) {
  if (!config.clientSecret && config.flow !== 'client_credentials') return [];
  return [config.authorizeUrl, config.tokenUrl, config.deviceUrl].filter(Boolean).filter((u) => {
    try { const url = new URL(u); return url.protocol === 'http:' && !/^(localhost|127\.|\[::1\]$)/.test(url.hostname); } catch { return false; }
  });
}

module.exports = { validateOAuthConfig, insecureEndpoints, FLOWS, CLIENT_AUTH };
