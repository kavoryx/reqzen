'use strict';

// PKCE (RFC 7636) and the per-attempt state value. All random values come from the system's secure random source.

const crypto = require('node:crypto');

const b64url = (buffer) => buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** A code verifier of 64 characters (the allowed range is 43 to 128). */
function generateVerifier() { return b64url(crypto.randomBytes(48)); }

/** The S256 challenge for a verifier. */
function challengeFor(verifier) { return b64url(crypto.createHash('sha256').update(String(verifier), 'ascii').digest()); }

/** An unguessable value tying the browser callback to this attempt. */
function generateState() { return b64url(crypto.randomBytes(24)); }

/** Compares two secret strings without leaking where they differ. */
function sameSecret(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

module.exports = { generateVerifier, challengeFor, generateState, sameSecret, b64url };
