'use strict';

// Request signing. A signer receives the final request and returns the headers to add; it makes no network call and
// does not change anything else. One reference signer is included: AWS Signature Version 4, the canonical-request
// scheme many cloud providers use.
//
//   signer.sign({ method, url, headers, body, now }) -> { headers }

const crypto = require('node:crypto');

const sha256Hex = (data) => crypto.createHash('sha256').update(data).digest('hex');
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data, 'utf8').digest();

/** RFC 3986 encoding as AWS wants it: unreserved characters stay, everything else is %XX in upper case. */
function awsEncode(text, keepSlash = false) {
  let out = '';
  for (const byte of Buffer.from(String(text), 'utf8')) {
    const ch = String.fromCharCode(byte);
    if (/[A-Za-z0-9\-._~]/.test(ch) || (keepSlash && ch === '/')) out += ch;
    else out += `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

function canonicalPath(pathname, service) {
  const raw = pathname || '/';
  // The path as it goes on the wire. Every service except S3 encodes it once more ("twice" overall); S3 encodes the real key once.
  const segments = raw.split('/');
  if (service === 's3') {
    return segments.map((segment) => { let decoded = segment; try { decoded = decodeURIComponent(segment); } catch { /* keep as sent */ } return awsEncode(decoded); }).join('/') || '/';
  }
  return segments.map((segment) => awsEncode(segment)).join('/') || '/';
}

function canonicalQuery(search) {
  const pairs = [];
  for (const [name, value] of new URLSearchParams(search)) pairs.push([awsEncode(name), awsEncode(value)]);
  pairs.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0));
  return pairs.map(([name, value]) => `${name}=${value}`).join('&');
}

const amzDate = (date) => date.toISOString().replace(/[:-]|\.\d{3}/g, '');

/**
 * Signs a request. `credentials` is { accessKeyId, secretAccessKey, sessionToken?, region, service }.
 * Returns { headers, canonicalRequest, stringToSign, signature } so tests can check each step against the published ones.
 */
function signV4(request, credentials, { signContentHash } = {}) {
  const { accessKeyId, secretAccessKey, sessionToken, region, service } = credentials;
  if (!accessKeyId || !secretAccessKey) throw new Error('An access key ID and a secret access key are required.');
  if (!region || !service) throw new Error('A region and a service name are required.');
  const url = new URL(request.url);
  const date = request.now instanceof Date ? request.now : new Date(request.now || Date.now());
  const stamp = amzDate(date);
  const day = stamp.slice(0, 8);
  const body = request.body === undefined || request.body === null ? '' : request.body;
  const payloadHash = sha256Hex(typeof body === 'string' ? Buffer.from(body, 'utf8') : body);

  // The headers that are signed: what the caller sends (except the ones signing replaces), plus host and date.
  const given = {};
  for (const [name, value] of Object.entries(request.headers || {})) {
    const lower = name.toLowerCase();
    if (['authorization', 'x-amz-date', 'x-amz-security-token', 'x-amz-content-sha256'].includes(lower)) continue;
    given[lower] = String(value).trim().replace(/\s+/g, ' ');
  }
  given.host = url.host;
  given['x-amz-date'] = stamp;
  if (sessionToken) given['x-amz-security-token'] = sessionToken;
  const addHash = signContentHash === undefined ? service === 's3' : signContentHash;
  if (addHash) given['x-amz-content-sha256'] = payloadHash;

  const names = Object.keys(given).sort();
  const canonicalHeaders = names.map((name) => `${name}:${given[name]}\n`).join('');
  const signedHeaders = names.join(';');
  const canonicalRequest = [String(request.method).toUpperCase(), canonicalPath(url.pathname, service), canonicalQuery(url.search), canonicalHeaders, signedHeaders, payloadHash].join('\n');
  const scope = `${day}/${region}/${service}/aws4_request`;
  const stringToSign = ['AWS4-HMAC-SHA256', stamp, scope, sha256Hex(canonicalRequest)].join('\n');
  const key = hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, day), region), service), 'aws4_request');
  const signature = crypto.createHmac('sha256', key).update(stringToSign, 'utf8').digest('hex');
  const headers = {
    'X-Amz-Date': stamp,
    Authorization: `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    ...(sessionToken ? { 'X-Amz-Security-Token': sessionToken } : {}),
    ...(addHash ? { 'X-Amz-Content-Sha256': payloadHash } : {}),
  };
  return { headers, canonicalRequest, stringToSign, signature };
}

/** The reference signer: AWS Signature Version 4. Others can follow the same two-line shape. */
function awsV4Signer(credentials, options) {
  return { name: 'aws-sigv4', sign: (request) => ({ headers: signV4(request, credentials, options).headers }) };
}

module.exports = { signV4, awsV4Signer, awsEncode, canonicalQuery, canonicalPath };
