// The one function every prompt passes through before it reaches a model (SEC-A10).
// It combines: values registered during this session (lib/aiRedaction.js), header/key-value/JWT/provider-key patterns,
// high-entropy strings, and names such as "authorization" or "password" wherever they appear as object keys.
// Run it LAST, after the prompt is fully assembled.

const aiRedaction = require('./aiRedaction');

const MASK = '[REDACTED]';
const BEARER_BASIC = /\b(bearer|basic)\s+[A-Za-z0-9._~+/-]+=*/gi;
const EXTRA_PREFIX = /\b(?:AKIA[0-9A-Z]{16}|sk_(?:live|test)_[A-Za-z0-9]{16,}|pk_live_[A-Za-z0-9]{16,}|npm_[A-Za-z0-9]{30,}|glpat-[A-Za-z0-9_-]{16,})\b/g;
const CANDIDATE = /[A-Za-z0-9_+=-]{24,}/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HEX_ONLY = /^[0-9a-f]+$/i;

const entropy = (text) => {
  const counts = new Map();
  for (const ch of text) counts.set(ch, (counts.get(ch) || 0) + 1);
  let sum = 0;
  for (const n of counts.values()) { const p = n / text.length; sum -= p * Math.log2(p); }
  return sum;
};

/** True for strings that look like a generated secret: long, mixed lower/upper/digits, high entropy; not UUIDs or plain hashes. */
function looksLikeSecret(token) {
  if (UUID.test(token) || HEX_ONLY.test(token)) return false;
  const digits = (token.match(/[0-9]/g) || []).length;
  return /[a-z]/.test(token) && /[A-Z]/.test(token) && digits >= 2 && entropy(token) >= 3.8;
}

function redactString(text, { secrets = [], extraPatterns = [] } = {}) {
  let out = String(text ?? '');
  for (const secret of [...secrets].filter((s) => typeof s === 'string' && s.trim()).sort((a, b) => b.length - a.length)) {
    out = out.split(secret).join(MASK);
  }
  out = out.replace(BEARER_BASIC, `$1 ${MASK}`);
  out = aiRedaction.redact(out);
  out = out.replace(EXTRA_PREFIX, MASK);
  out = out.replace(CANDIDATE, (token) => (looksLikeSecret(token) ? MASK : token));
  for (const pattern of extraPatterns) {
    if (pattern instanceof RegExp) out = out.replace(new RegExp(pattern.source, pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`), MASK);
  }
  return out;
}

/**
 * Returns the same shape as `value` with secrets replaced by "[REDACTED]". Works on strings, arrays and nested objects;
 * a value stored under a sensitive key (authorization, token, password, secret, apiKey, ...) is always masked.
 */
function redactForModel(value, options = {}, key = '', depth = 0) {
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth > 20) return MASK;
  if (typeof value === 'string') return key && aiRedaction.sensitiveName(key) && value !== '' ? MASK : redactString(value, options);
  if (Array.isArray(value)) return value.map((item) => redactForModel(item, options, key, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [name, item] of Object.entries(value)) {
      out[name] = item !== null && typeof item === 'object' ? redactForModel(item, options, aiRedaction.sensitiveName(name) ? '' : name, depth + 1)
        : aiRedaction.sensitiveName(name) && item !== '' && item != null ? MASK : redactForModel(item, options, name, depth + 1);
    }
    return out;
  }
  return value;
}

/** Redacts the text fields of a {system, user} prompt. */
const redactPrompt = (prompt, options) => ({ ...prompt, system: redactString(prompt.system, options), user: redactString(prompt.user, options) });

module.exports = { redactForModel, redactPrompt, looksLikeSecret, MASK };
