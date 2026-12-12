'use strict';

// Fills {{$...}} values into a request just before it is sent: dynamic values ({{$uuid}}) and captured values
// ({{$capture.NAME}}). This runs in the main process so a secret capture never reaches the window. It returns a copy;
// the saved request keeps its template text.

const { resolveDynamic, dynamicTokens, replaceDynamicTokens, seededRandom } = require('./variables');
const { MASK } = require('./capture');

const CAPTURE = /\{\{\s*\$capture\.([A-Za-z][A-Za-z0-9_]{0,39})\s*\}\}/g;
const MAX_DEPTH = 12;


/**
 * options: { captures (store), environmentId, seed, env, now, mask (true for the preview: secret captures show as dots) }
 * Returns { run, problems, items: [{ token, value, secret }], secrets: [value] }.
 */
function substituteRun(run, options = {}) {
  const { captures, environmentId = '', seed, env, now, mask = false } = options;
  const problems = [];
  const items = [];
  const secrets = [];
  const random = seed !== undefined && seed !== null && seed !== '' ? seededRandom(seed) : undefined;

  // In the address a value is encoded, so a captured value with a slash or a space cannot change the path.
  const text = (value, encode = false) => {
    if (typeof value !== 'string' || !value.includes('{{')) return value;
    const shape = (v) => encode ? encodeURIComponent(v) : v;
    let out = value.replace(CAPTURE, (token, name) => {
      if (!captures) { problems.push(`${token.trim()} cannot be used here.`); return token; }
      const found = captures.get(name, environmentId);
      if (found.error) { problems.push(found.error); return token; }
      items.push({ token: token.trim(), value: found.secret && mask ? MASK : found.value, secret: found.secret });
      if (found.secret) secrets.push(found.value);
      return shape(found.secret && mask ? MASK : found.value);
    });
    out = replaceDynamicTokens(out, (token) => {
      const dynamic = resolveDynamic(token, { random, env, now });
      if (dynamic.problems.length) { problems.push(...dynamic.problems); return token; }
      for (const item of dynamic.values) items.push({ ...item, secret: false });
      return shape(dynamic.text);
    });
    return out;
  };
  const walk = (value, depth = 0) => {
    if (depth > MAX_DEPTH) return value;
    if (typeof value === 'string') return text(value);
    if (Array.isArray(value)) return value.map((item) => walk(item, depth + 1));
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, depth + 1)]));
    return value;
  };

  const next = { ...run, url: text(run && run.url, true), headers: walk(run && run.headers), body: walk(run && run.body) };
  return { run: problems.length ? run : next, problems: [...new Set(problems)], items, secrets };
}

/** True when a request uses any {{$...}} value, so ordinary requests skip the work. */
function usesDynamicValues(run) {
  const probe = (value, depth = 0) => {
    if (depth > MAX_DEPTH) return false;
    if (typeof value === 'string') return value.includes('{{') && (dynamicTokens(value).length > 0 || /\{\{\s*\$capture\./.test(value));
    if (Array.isArray(value)) return value.some((item) => probe(item, depth + 1));
    if (value && typeof value === 'object') return Object.values(value).some((item) => probe(item, depth + 1));
    return false;
  };
  return probe(run && run.url) || probe(run && run.headers) || probe(run && run.body);
}

module.exports = { substituteRun, usesDynamicValues, CAPTURE };
