// Rules for sending a request from the desktop app. Pure functions, so they can be tested without Electron.
// The allow-list comes from configured environments and the open snapshot, never from the page.

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const RESERVED = new Set(['authorization', 'proxy-authorization', 'cookie', 'host', 'content-length', 'x-target-authorization']);
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const SENSITIVE_HEADERS = new Set(['authorization', 'proxy-authorization', 'cookie', 'x-api-key', 'x-auth-token']);
const { normalizeOrigin } = require('./networkPolicy');

function isLoopback(url) {
  return url.protocol === 'http:' && (url.hostname.toLowerCase() === 'localhost'
    || require('./networkPolicy').classifyAddress(url.hostname) === 'loopback');
}

/**
 * Checks one run. Returns { problems, production } where problems is the list of reasons to refuse (empty = allowed).
 * `run` is what the page sends: method, url, headers (without Authorization), body, environmentName,
 * confirmEnvironment, confirmWrite, acceptIncomplete, token.
 */
function checkRun(snapshot, run, operation) {
  const problems = [];
  const environmentId = String(run.environmentId || '');
  const env = (snapshot.environments || []).find((e) => e.environmentId === environmentId);
  if (!environmentId) problems.push('Choose an environment by its ID.');
  if (!env || !env.enabled) problems.push('Choose an enabled environment.');
  if (env && env.name !== run.environmentName) problems.push('The selected environment changed. Prepare the request again.');
  // Whether the environment name must be typed is set per environment and method (see lib/confirmations.js).
  if (run.confirmRequired === true && run.confirmEnvironment !== run.environmentName) {
    problems.push(`Type the environment name exactly to confirm: ${run.environmentName || '(none)'}.`);
  }

  let url;
  try {
    url = new URL(run.url);
  } catch {
    problems.push('The request address is not valid.');
  }
  if (url) {
    if (!['https:', 'http:'].includes(url.protocol)) {
      problems.push('Only http and https addresses can be used.');
    }
    if (url.username || url.password) problems.push('Addresses with a user name or password are refused.');
    if (env && normalizeOrigin(url.toString()) !== normalizeOrigin(env.baseUrl)) {
      problems.push(`The request must use the selected environment origin ${normalizeOrigin(env.baseUrl)}.`);
    }
    const sensitive = (!run.noAuth && typeof run.token === 'string' && run.token.trim() !== '')
      || !!(run.signing && typeof run.signing === 'object' && run.signing.type)
      || Object.keys(run.headers || {}).some((name) => SENSITIVE_HEADERS.has(name.toLowerCase()))
      || /token|password|secret|api.?key/i.test(String(run.body || ''));
    // Plain HTTP is allowed to any host (local development needs no TLS). Sending credentials over it needs a
    // confirmation, unless this environment is marked trustPlainHttp.
    if (url.protocol === 'http:' && sensitive && run.confirmInsecure !== true && !(env && env.trustPlainHttp === true)) {
      problems.push('Confirm sending credentials or sensitive data over unencrypted HTTP.');
    }
  }

  const method = String(run.method || '').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS', ...WRITE_METHODS].includes(method)) problems.push('This method cannot be sent.');

  if (operation && operation.schemaComplete === false && run.acceptIncomplete !== true) {
    problems.push('This API’s contract is incomplete. Tick the confirmation to send it anyway.');
  }

  // A custom request with no auth needs no token; it may then set its own Authorization header.
  const noAuth = run.noAuth === true;
  if (!noAuth) {
    if (typeof run.token !== 'string' || run.token.trim() === '') problems.push('Enter the access token for this run.');
    if (/[\r\n]/.test(run.token || '')) problems.push('The token contains a line break.');
  }

  for (const name of Object.keys(run.headers || {})) {
    const lower = name.toLowerCase();
    const ownAuth = noAuth && lower === 'authorization';
    if (RESERVED.has(lower) && !ownAuth) problems.push(`${name}: this header cannot be set here.`);
    if (/[\r\n]/.test(String(run.headers[name]))) problems.push(`${name}: the value contains a line break.`);
  }
  const bodyBytes = Number.isInteger(run.bodySize)
    ? run.bodySize
    : run.body !== null && run.body !== undefined
      ? Buffer.byteLength(Buffer.isBuffer(run.body) ? run.body : String(run.body), 'utf8')
      : 0;
  if (bodyBytes > MAX_BODY_BYTES) {
    problems.push('The request body is larger than 8 MB.');
  }

  return { problems, production: env ? env.production === true : false };
}

/** Removes every copy of the token from text (body or header values) before it reaches the page. */
function scrubToken(text, token) {
  if (!token || typeof text !== 'string') return text;
  return text.split(token).join('[token removed]');
}

module.exports = { checkRun, scrubToken, isLoopback, WRITE_METHODS, MAX_BODY_BYTES };
