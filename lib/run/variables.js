'use strict';

// Dynamic values such as {{$uuid}} or {{$randomInt(1,10)}}. One pure module, used by the window (for the preview and the
// send) and by tests. An unknown name is an error, never an empty string. With a seed the values repeat exactly.

const TOKEN = /\{\{\s*\$([A-Za-z][A-Za-z0-9_.]*)(?:\(([^)]*)\))?\s*\}\}/g;
const SENSITIVE_ENV = /(key|secret|token|password|passwd|credential|auth|cookie|session|private|cert)/i;
const ENV_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
const ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const NAMES = ['timestamp', 'isoDate', 'uuid', 'randomInt', 'randomString', 'env'];

/** A small deterministic generator (mulberry32). The same seed always gives the same sequence. */
function seededRandom(seed) {
  let state = (Number.isFinite(Number(seed)) ? Number(seed) : hash(String(seed))) >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function randomSource(seed) {
  if (seed !== undefined && seed !== null && seed !== '') return seededRandom(seed);
  return () => {
    const buffer = new Uint32Array(1);
    globalThis.crypto.getRandomValues(buffer);
    return buffer[0] / 4294967296;
  };
}

function uuidFrom(random) {
  const bytes = Array.from({ length: 16 }, () => Math.floor(random() * 256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function integerArgument(text) {
  return /^-?\d{1,15}$/.test(text.trim()) ? Number(text.trim()) : null;
}

/**
 * Resolves every {{$name}} in `text`.
 * options: seed (repeatable values), now (a Date or milliseconds, for tests), env (an object of environment values).
 * Returns { text, values: [{ token, value }], problems: [string] }. When there is a problem `text` is returned unchanged.
 */
function resolveDynamic(text, options = {}) {
  const input = String(text ?? '');
  if (!input.includes('{{$') && !/\{\{\s*\$/.test(input)) return { text: input, values: [], problems: [] };
  const random = options.random || randomSource(options.seed);
  const nowMs = options.now instanceof Date ? options.now.getTime() : typeof options.now === 'number' ? options.now : Date.now();
  const values = [];
  const problems = [];
  const out = input.replace(TOKEN, (token, name, args) => {
    const base = name.split('.')[0];
    // {{$capture.NAME}} is filled in from captured values by lib/run/substitute.js, not here.
    if (base === 'capture') return token;
    let value;
    if (name === 'timestamp' && args === undefined) value = String(Math.floor(nowMs / 1000));
    else if (name === 'isoDate' && args === undefined) value = new Date(nowMs).toISOString();
    else if (name === 'uuid' && args === undefined) value = uuidFrom(random);
    else if (name === 'randomInt' && args !== undefined) {
      const parts = args.split(',');
      const low = parts.length === 2 ? integerArgument(parts[0]) : null;
      const high = parts.length === 2 ? integerArgument(parts[1]) : null;
      if (low === null || high === null || low > high) problems.push(`${token.trim()} needs two whole numbers, the smaller first.`);
      else value = String(low + Math.floor(random() * (high - low + 1)));
    } else if (name === 'randomString' && args !== undefined) {
      const length = integerArgument(args);
      if (length === null || length < 1 || length > 256) problems.push(`${token.trim()} needs a length from 1 to 256.`);
      else value = Array.from({ length }, () => ALPHABET[Math.floor(random() * ALPHABET.length)]).join('');
    } else if (base === 'env' && name.startsWith('env.') && args === undefined) {
      const key = name.slice(4);
      if (!ENV_NAME.test(key)) problems.push(`${token.trim()} is not a valid environment variable name. Use capital letters, digits and underscores.`);
      else if (SENSITIVE_ENV.test(key)) problems.push(`${token.trim()} looks like a secret, so it is not available here.`);
      else if (options.env && typeof options.env[key] === 'string' && options.env[key] !== '') value = options.env[key];
      else problems.push(`The environment variable ${key} is not set.`);
    } else if (!NAMES.includes(base)) {
      problems.push(`${token.trim()} is not a known dynamic value. Known values: ${NAMES.map((n) => `$${n}`).join(', ')}.`);
    } else {
      problems.push(`${token.trim()} is not written correctly.`);
    }
    if (value === undefined) return token;
    values.push({ token: token.trim(), value });
    return value;
  });
  return problems.length ? { text: input, values: [], problems } : { text: out, values, problems };
}

/** Lists the dynamic tokens in a text without resolving them, for the preview. */
function dynamicTokens(text) {
  return [...String(text ?? '').matchAll(TOKEN)].map((m) => m[0].trim());
}

/** Calls `fn(token)` for every {{$...}} token and puts back what it returns. */
function replaceDynamicTokens(text, fn) {
  return String(text ?? '').replace(TOKEN, (token) => fn(token));
}

module.exports = { replaceDynamicTokens, NAMES, seededRandom, resolveDynamic, dynamicTokens };
