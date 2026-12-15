'use strict';
// Verification for the update channel (step S68, SEC-N21). Nothing is installed until BOTH checks pass:
//   1. the feed is signed by a release key the app trusts (ed25519 over the feed's canonical bytes, minus the signature), and
//   2. the downloaded installer has the size and SHA-256 the signed feed promises.
// Release keys ship inside the app (release-keys.json), so a feed signed with any other key is refused.
const crypto = require('node:crypto');
const fs = require('node:fs');
const { canonical } = require('../rulePacks/format');

/** The release keys this build trusts: [{ keyId, publicKey (base64 SPKI) }]. Filled in when the release key is created (docs/RELEASING.md). */
function builtInKeys() {
  try { return JSON.parse(fs.readFileSync(require('node:path').join(__dirname, 'release-keys.json'), 'utf8')).keys || []; } catch { return []; }
}

/** The bytes a feed signature covers: the feed without its signature. */
function feedBytes(feed) {
  const { signature: _signature, ...rest } = feed;
  return Buffer.from(canonical(rest), 'utf8');
}

/** The signature block to put in the feed. The private key stays with the release engineer (CI secret) and is never in the repository. */
function signFeed(feed, privateKeyPem, keyId) {
  return { algorithm: 'ed25519', keyId, value: crypto.sign(null, feedBytes(feed), crypto.createPrivateKey(privateKeyPem)).toString('base64') };
}

function generateKeyPair(keyId = 'release-1') {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { keyId, publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

/** @returns {{ok: boolean, keyId?: string, problem?: string}} */
function verifyFeed(feed, trustedKeys = builtInKeys()) {
  if (!Array.isArray(trustedKeys) || trustedKeys.length === 0) return { ok: false, problem: 'This build has no release key, so updates cannot be verified and are not installed.' };
  const sig = feed && feed.signature;
  if (!sig || sig.algorithm !== 'ed25519' || !sig.value) return { ok: false, problem: 'The update feed is not signed.' };
  const key = trustedKeys.find((k) => k && k.keyId === sig.keyId);
  if (!key) return { ok: false, problem: 'The update feed is signed with a key this app does not trust.' };
  try {
    const publicKey = crypto.createPublicKey({ key: Buffer.from(key.publicKey, 'base64'), format: 'der', type: 'spki' });
    return crypto.verify(null, feedBytes(feed), publicKey, Buffer.from(sig.value, 'base64')) ? { ok: true, keyId: key.keyId } : { ok: false, problem: 'The update feed signature does not match its content. It was changed after signing.' };
  } catch {
    return { ok: false, problem: 'The update feed signature could not be checked.' };
  }
}

/** SHA-256 of a file, read in pieces so a large installer is never held in memory. */
function sha256File(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/** @returns {Promise<{ok: boolean, problem?: string}>} */
async function verifyFile(file, expected) {
  try {
    const stat = fs.statSync(file);
    if (stat.size !== expected.size) return { ok: false, problem: 'The downloaded installer is not the size the signed feed promises.' };
    const actual = await sha256File(file);
    // Constant-time compare: the digest is public, but there is no reason to leak where two values differ.
    const a = Buffer.from(actual, 'hex');
    const b = Buffer.from(String(expected.sha256), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b) ? { ok: true } : { ok: false, problem: 'The downloaded installer does not match its checksum. It was not installed.' };
  } catch {
    return { ok: false, problem: 'The downloaded installer could not be read.' };
  }
}

module.exports = { builtInKeys, feedBytes, signFeed, generateKeyPair, verifyFeed, sha256File, verifyFile };
