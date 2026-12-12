'use strict';
// Everything the CLI prints or writes goes through here (step S44, SEC-N12). Known secrets (the token from the environment) are removed
// by value first; then the same patterns the app uses for AI prompts remove bearer tokens, key=value secrets, JWTs and long random strings.
const { redactForModel } = require('../lib/redaction');
const aiRedaction = require('../lib/aiRedaction');

function createRedactor(secrets = []) {
  const known = secrets.filter((s) => typeof s === 'string' && s.length >= 4);
  for (const s of known) { try { aiRedaction.registerSecret(s, 1); } catch { /* best effort */ } }
  const text = (value) => String(redactForModel(String(value == null ? '' : value), { secrets: known }));
  const deep = (value) => redactForModel(value, { secrets: known });
  return { text, deep, known };
}

module.exports = { createRedactor };
