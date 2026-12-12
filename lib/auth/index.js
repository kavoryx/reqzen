'use strict';

// One place that turns a request's auth setting into what is added to the final request.
//   auth = { type: 'basic' | 'digest' | 'apikey' | 'sigv4', ...fields }
// `apply` is for the types that need only the request; Digest also needs the server's challenge, so it has its own step.

const { basicHeader } = require('./basic');
const { applyApiKey, checkApiKey } = require('./apiKey');
const { signV4 } = require('./signing');
const { parseChallenge, digestHeader } = require('./digest');

const TYPES = ['basic', 'digest', 'apikey', 'sigv4'];

/** Problems with an auth setting, in plain words. Empty means it can be used. */
function checkAuth(auth) {
  if (!auth || !TYPES.includes(auth.type)) return ['Choose an authentication type.'];
  if (auth.type === 'basic' || auth.type === 'digest') {
    const problems = [];
    if (!String(auth.username || '').trim()) problems.push('Enter a user name.');
    if (auth.type === 'basic' && String(auth.username || '').includes(':')) problems.push('A Basic user name cannot contain a colon.');
    return problems;
  }
  if (auth.type === 'apikey') return checkApiKey(auth).problems;
  const problems = [];
  if (!auth.accessKeyId) problems.push('Enter the access key ID.');
  if (!auth.secretAccessKey) problems.push('Enter the secret access key.');
  if (!auth.region) problems.push('Enter the region.');
  if (!auth.service) problems.push('Enter the service name.');
  return problems;
}

/** The secret values of an auth setting, so they can be masked wherever they might be echoed. */
function secretsOf(auth) {
  if (!auth) return [];
  return [auth.password, auth.value, auth.secretAccessKey, auth.sessionToken, auth.type === 'basic' && auth.username && auth.password ? Buffer.from(`${auth.username}:${auth.password}`).toString('base64') : '']
    .filter((v) => typeof v === 'string' && v.length >= 4);
}

/** Adds the credential for basic, apikey and sigv4. Returns the new { url, headers }. */
function apply(auth, request) {
  if (auth.type === 'basic') return { url: request.url, headers: { ...request.headers, Authorization: basicHeader(auth.username, auth.password) } };
  if (auth.type === 'apikey') {
    const added = applyApiKey(request, auth);
    const merged = { ...request.headers };
    for (const [name, value] of Object.entries(added.headers)) {
      for (const existing of Object.keys(merged)) if (existing.toLowerCase() === name.toLowerCase()) delete merged[existing];
      merged[name] = value;
    }
    return { url: added.url, headers: merged };
  }
  if (auth.type === 'sigv4') {
    const signed = signV4({ ...request }, auth);
    return { url: request.url, headers: { ...request.headers, ...signed.headers } };
  }
  throw new Error('This authentication type needs a server challenge first.');
}

module.exports = { TYPES, checkAuth, secretsOf, apply, parseChallenge, digestHeader };
