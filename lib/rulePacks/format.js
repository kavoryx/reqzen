'use strict';
// The rule-pack format (step S47, doc 09, SEC-N16). A pack is plain JSON and never code:
//   { manifest: { id, version, name, author, description?, frameworks[], signature? },
//     rules: [ <scan rule set>, ... ],                       each is a normal Reqzen rule set (HTTP, or kind "graphql")
//     tests: [ { fixture, ruleSet?, expectedOperations: [ { method, path } ] } ],
//     fixtures: { <name>: { service?, files: { "relative/path": "file text" } } } }
// This file holds the limits and the one canonical byte form that a signature and a hash are made over.
const crypto = require('node:crypto');

const LIMITS = Object.freeze({
  totalBytes: 512 * 1024, ruleSets: 10, tests: 20, expected: 200, fixtures: 20, fixtureFiles: 50, fileBytes: 64 * 1024, fixtureBytes: 256 * 1024,
  frameworks: 10, depth: 12, shortText: 2000, name: 80, description: 500,
});
const ID = /^[a-z0-9][a-z0-9-]{1,63}$/;
const SEMVER = /^\d+\.\d+\.\d+$/;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** JSON with sorted keys and no whitespace, so the same pack always has the same bytes. Throws on anything JSON cannot hold. */
function canonical(value) {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') { if (!Number.isFinite(value)) throw new Error('A number is not finite.'); return JSON.stringify(value); }
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().filter((k) => value[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  throw new Error('A value is not JSON.');
}

/** The part a signature covers: everything except the signature itself. */
function signedPart(pack) {
  const { signature: _signature, ...manifest } = pack.manifest || {};
  return { manifest, rules: pack.rules, tests: pack.tests === undefined ? [] : pack.tests, fixtures: pack.fixtures === undefined ? {} : pack.fixtures };
}
const signedBytes = (pack) => Buffer.from(canonical(signedPart(pack)), 'utf8');
const packHash = (pack) => crypto.createHash('sha256').update(signedBytes(pack)).digest('hex');

module.exports = { LIMITS, ID, SEMVER, FORBIDDEN_KEYS, canonical, signedPart, signedBytes, packHash };
