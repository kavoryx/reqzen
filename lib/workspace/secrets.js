// The pre-save secret scan (SEC-N24): nothing that looks like a secret is ever written to a workspace folder.
// It uses the same detection as the AI redaction (sensitive names, bearer and basic values, provider key prefixes, high-entropy strings)
// plus passwords inside addresses. A finding is either left out of the file (`omit`, the default) or stops the save (`block`).
const aiRedaction = require('../aiRedaction');
const redaction = require('../redaction');

const URL_CREDENTIALS = /\b[a-z][a-z0-9+.-]*:\/\/[^\s/@:]+:[^\s/@]+@/i;
// Fields whose names look sensitive but which only choose a kind or name a header, never hold a secret.
const STRUCTURAL = new Set(['auth', 'authKey', 'tokenType', 'authType', 'tokenTypeId', 'key']);

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Every place in `value` that holds something secret-looking: [{ path: ['a', 0, 'b'], reason }]. */
function scan(value, { allow = STRUCTURAL } = {}) {
  const found = [];
  const walk = (node, path, key, depth) => {
    if (depth > 30 || node == null) return;
    if (typeof node === 'string') {
      if (node === '') return;
      if (key && !allow.has(key) && aiRedaction.sensitiveName(key)) found.push({ path, reason: 'sensitive-name' });
      else if (URL_CREDENTIALS.test(node)) found.push({ path, reason: 'url-credentials' });
      else if (redaction.redactForModel(node) !== node) found.push({ path, reason: 'secret-pattern' });
      return;
    }
    if (Array.isArray(node)) { node.forEach((item, i) => walk(item, [...path, i], key, depth + 1)); return; }
    if (isObject(node)) {
      // A { name, value } or { key, value } pair (a variable, a header, a form field) is secret when its name is: the value's own key says nothing.
      const label = typeof node.name === 'string' ? node.name : node.key;
      const named = typeof label === 'string' && typeof node.value === 'string' && node.value !== '' && aiRedaction.sensitiveName(label);
      for (const [k, v] of Object.entries(node)) {
        if (named && k === 'value') found.push({ path: [...path, k], reason: 'sensitive-name' });
        else walk(v, [...path, k], k, depth + 1);
      }
    }
  };
  walk(value, [], '', 0);
  return found;
}

/** A copy of `value` with each found string replaced by an empty string. */
function omit(value, findings) {
  const copy = structuredClone(value);
  for (const { path } of findings) {
    let at = copy;
    for (let i = 0; i < path.length - 1; i += 1) at = at[path[i]];
    at[path[path.length - 1]] = '';
  }
  return copy;
}

/** "environments/dev.json › variables › token" for messages. Never includes the value. */
const describe = (file, path) => [file, ...path.map(String)].join(' › ');

module.exports = { scan, omit, describe, STRUCTURAL };
