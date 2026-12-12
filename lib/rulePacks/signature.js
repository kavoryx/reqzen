'use strict';
// Signatures and provenance for rule packs (step S47, SEC-N16). Ed25519 over the pack's canonical bytes (format.js). The public key travels
// inside the pack, so a valid signature proves the pack was not changed since that key signed it; it does not prove who the key belongs to.
// "Verified" therefore needs the key's fingerprint to be one the user (or the app) trusts. A pack changed after signing is "tampered".
const crypto = require('node:crypto');
const { signedBytes } = require('./format');

/** Keys the app itself trusts. First-party packs are signed with a key whose fingerprint is added here at release time (step S68). */
const BUILT_IN_TRUSTED = Object.freeze([]);

const fingerprintOf = (publicKeyB64) => {
  const hex = crypto.createHash('sha256').update(Buffer.from(String(publicKeyB64), 'base64')).digest('hex').slice(0, 32);
  return hex.match(/.{4}/g).join(' ');
};

/** A new key pair for a pack author: the private key stays with the author and never goes in a pack. */
function generateKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  return { publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
}

/** The signature block to put in manifest.signature. */
function sign(pack, privateKeyPem, publicKeyB64) {
  const value = crypto.sign(null, signedBytes(pack), crypto.createPrivateKey(privateKeyPem)).toString('base64');
  return { algorithm: 'ed25519', publicKey: publicKeyB64, value };
}

/** @returns {{ status: 'unsigned' | 'valid' | 'tampered', fingerprint: string }} */
function verify(pack) {
  const block = pack && pack.manifest && pack.manifest.signature;
  if (block === undefined || block === null) return { status: 'unsigned', fingerprint: '' };
  if (typeof block !== 'object' || block.algorithm !== 'ed25519' || typeof block.publicKey !== 'string' || typeof block.value !== 'string') return { status: 'tampered', fingerprint: '' };
  try {
    const key = crypto.createPublicKey({ key: Buffer.from(block.publicKey, 'base64'), format: 'der', type: 'spki' });
    const ok = crypto.verify(null, signedBytes(pack), key, Buffer.from(block.value, 'base64'));
    return { status: ok ? 'valid' : 'tampered', fingerprint: fingerprintOf(block.publicKey) };
  } catch { return { status: 'tampered', fingerprint: '' }; }
}

/** What to show the user: verified (valid + trusted key), signed-untrusted (valid, key unknown), unsigned, or tampered. */
function provenance(pack, trustedFingerprints = []) {
  const result = verify(pack);
  const trusted = new Set([...BUILT_IN_TRUSTED, ...trustedFingerprints]);
  if (result.status === 'valid') return { status: trusted.has(result.fingerprint) ? 'verified' : 'signed-untrusted', fingerprint: result.fingerprint };
  return result;
}

module.exports = { generateKeyPair, sign, verify, provenance, fingerprintOf, BUILT_IN_TRUSTED };
