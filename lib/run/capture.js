'use strict';

// Capture rules: after a response, pull a value out of it and keep it for later requests as {{$capture.NAME}}.
// A captured value remembers the environment it came from and is refused anywhere else (same rule as chat bindings, SEC-N05).
// A secret value is kept in the secrets store and shown masked; the saved file holds only a reference.

const vm = require('node:vm');
const crypto = require('node:crypto');
const { checkRegex } = require('../safeRegex');
const { sensitiveName } = require('../aiRedaction');

const NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const SOURCES = ['body', 'header', 'status'];
const SCOPES = ['run', 'environment', 'collection'];
const MAX_RULES = 50;
const MAX_VALUE = 2000;
const REGEX_TIMEOUT_MS = 50;
const BLOCKED_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MASK = '••••••';

/** Splits "data.items[0].id" into ['data','items','0','id']. Returns null when the path is not acceptable. */
function parsePath(path) {
  const text = String(path || '').trim().replace(/^\$\.?/, '');
  if (!text || text.length > 200) return null;
  const parts = [];
  for (const piece of text.split('.')) {
    const match = /^([A-Za-z_][A-Za-z0-9_-]*)((?:\[\d{1,6}\])*)$/.exec(piece);
    if (!match) return null;
    parts.push(match[1]);
    for (const index of match[2].matchAll(/\[(\d+)\]/g)) parts.push(index[1]);
  }
  if (parts.length > 20 || parts.some((part) => BLOCKED_KEYS.has(part))) return null;
  return parts;
}

/** Checks one rule. `existing` are the saved rules; `selfId` is this rule's id when editing. */
function validateRule(input, existing = [], selfId = null) {
  const problems = [];
  const name = String(input?.name || '').trim();
  if (!NAME.test(name)) problems.push('Name must start with a letter and use only letters, digits and _ (up to 40 characters).');
  else if (existing.some((rule) => rule.id !== selfId && rule.name.toLowerCase() === name.toLowerCase())) problems.push('A capture with this name already exists.');
  const source = String(input?.source || '');
  const scope = String(input?.scope || 'run');
  if (!SOURCES.includes(source)) problems.push('Choose where the value comes from: body, header or status.');
  if (!SCOPES.includes(scope)) problems.push('Choose how long to keep it: this run, this environment or this collection.');
  const rule = { id: selfId || `capture:${crypto.randomUUID()}`, name, source, scope, operationId: String(input?.operationId || ''), secret: input?.secret === true };
  if (source === 'body') {
    const path = String(input?.path || '').trim();
    const regex = String(input?.regex || '');
    if (!path && !regex) problems.push('Give a path into the JSON body, or a pattern to match.');
    if (path && !parsePath(path)) problems.push('The path must look like data.items[0].id.');
    if (regex) {
      const checked = checkRegex(regex);
      if (!checked.ok) problems.push(`The pattern is not allowed: ${checked.reason}`);
    }
    rule.path = path;
    rule.regex = regex;
  } else if (source === 'header') {
    const header = String(input?.header || '').trim();
    if (!/^[A-Za-z0-9-]{1,100}$/.test(header)) problems.push('Give the header name, for example Location.');
    rule.header = header;
    const regex = String(input?.regex || '');
    if (regex) { const checked = checkRegex(regex); if (!checked.ok) problems.push(`The pattern is not allowed: ${checked.reason}`); }
    rule.regex = regex;
  }
  // A name or place that looks like a credential is always kept as a secret.
  if (sensitiveName(name) || sensitiveName(rule.path || '') || sensitiveName(rule.header || '')) rule.secret = true;
  if (existing.length >= MAX_RULES && !existing.some((item) => item.id === selfId)) problems.push(`There is a limit of ${MAX_RULES} capture rules.`);
  return { problems, value: rule };
}

function matchRegex(regex, text) {
  try {
    const result = vm.runInNewContext('(function(){var m = new RegExp(re).exec(s); return m ? (m[1] !== undefined ? m[1] : m[0]) : null;})()', { re: regex, s: text }, { timeout: REGEX_TIMEOUT_MS });
    return result === null ? { error: 'The pattern did not match the response.' } : { value: String(result) };
  } catch {
    return { error: 'The pattern could not be applied to the response.' };
  }
}

/** Reads the value one rule asks for from a response { status, headers, body }. Returns { value } or { error }. */
function extractValue(rule, response) {
  let value;
  if (rule.source === 'status') {
    if (typeof response?.status !== 'number') return { error: 'The response has no status.' };
    value = String(response.status);
  } else if (rule.source === 'header') {
    const wanted = String(rule.header || '').toLowerCase();
    const found = Object.entries(response?.headers || {}).find(([key]) => key.toLowerCase() === wanted);
    if (!found) return { error: `The response has no ${rule.header} header.` };
    value = String(found[1]);
    if (rule.regex) { const m = matchRegex(rule.regex, value); if (m.error) return m; value = m.value; }
  } else {
    const body = typeof response?.body === 'string' ? response.body : '';
    if (rule.path) {
      let node;
      try { node = JSON.parse(body); } catch { return { error: 'The response is not valid JSON.' }; }
      for (const part of parsePath(rule.path) || []) {
        if (node === null || typeof node !== 'object' || !Object.hasOwn(node, part)) return { error: 'The configured response property was not found.' };
        node = node[part];
      }
      if (!['string', 'number', 'boolean'].includes(typeof node)) return { error: 'The captured property must be a single text, number or true/false value.' };
      value = String(node);
      if (rule.regex) { const m = matchRegex(rule.regex, value); if (m.error) return m; value = m.value; }
    } else if (rule.regex) {
      const m = matchRegex(rule.regex, body);
      if (m.error) return m;
      value = m.value;
    } else return { error: 'The rule has no path or pattern.' };
  }
  if (value === '' || value.length > MAX_VALUE) return { error: 'The captured value is empty or too long.' };
  return { value };
}

/** Applies every rule that belongs to this operation. Returns { captured: [...], errors: [{name, error}] }. */
function applyRules(rules, response, { operationId, environmentId, now = Date.now() } = {}) {
  const captured = [];
  const errors = [];
  for (const rule of rules) {
    if (rule.operationId && operationId && rule.operationId !== operationId) continue;
    const result = extractValue(rule, response);
    if (result.error) errors.push({ name: rule.name, error: result.error });
    else captured.push({ name: rule.name, value: result.value, scope: rule.scope, secret: rule.secret === true, sourceEnvironmentId: environmentId || '', capturedAt: now });
  }
  return { captured, errors };
}

/**
 * Keeps captured values. `run` values stay in memory; `environment` and `collection` values are saved to `file`;
 * secret values go to the secrets store and only a reference is saved.
 * options: { file, storage (readJson/writeJson), secrets (set/get/delete), workspaceId }
 */
function createCaptureStore({ file, storage, secrets, workspaceId = 'default' } = {}) {
  const memory = new Map();
  const load = () => {
    if (!file || !storage) return {};
    try { const data = storage.readJson(file); return data && typeof data === 'object' && !Array.isArray(data) ? data : {}; } catch { return {}; }
  };
  const key = (name, environmentId) => `${String(name).toLowerCase()}@${environmentId || ''}`;
  const secretRef = (name, environmentId) => `capture:${workspaceId}:${environmentId || 'none'}:${String(name).toLowerCase()}`.replace(/[^A-Za-z0-9:_.-]/g, '_');

  return {
    put(items) {
      const saved = load();
      let dirty = false;
      for (const item of items) {
        const k = key(item.name, item.sourceEnvironmentId);
        const record = { name: item.name, scope: item.scope, secret: item.secret, sourceEnvironmentId: item.sourceEnvironmentId, capturedAt: item.capturedAt };
        if (item.secret) {
          if (!secrets) continue;
          const ref = secretRef(item.name, item.sourceEnvironmentId);
          secrets.set(ref, item.value);
          record.ref = ref;
        } else record.value = item.value;
        if (item.scope === 'run') { memory.set(k, record); if (k in saved) { delete saved[k]; dirty = true; } }
        else { saved[k] = record; memory.delete(k); dirty = true; }
      }
      if (dirty && file && storage) storage.writeJson(file, saved);
    },
    /** The value for {{$capture.NAME}} in this environment. Returns { value, secret } or { error }. */
    get(name, environmentId) {
      const k = key(name, environmentId);
      const record = memory.get(k) || load()[k];
      if (!record) {
        const elsewhere = [...memory.values(), ...Object.values(load())].find((r) => r.name.toLowerCase() === String(name).toLowerCase());
        return elsewhere
          ? { error: `${name} was captured in a different environment, so it cannot be used here. Send the source request in this environment first.` }
          : { error: `${name} has not been captured yet. Send the request that captures it first.` };
      }
      if (record.secret) {
        const value = secrets ? secrets.get(record.ref) : '';
        return value ? { value, secret: true } : { error: `${name} is no longer available. Send the request that captures it again.` };
      }
      return { value: record.value, secret: false };
    },
    /** Names and masked values for the list in the window. Secret values are never returned. */
    list(environmentId) {
      const all = [...memory.values(), ...Object.values(load())].filter((r) => r.sourceEnvironmentId === (environmentId || ''));
      return all.map((r) => ({ name: r.name, scope: r.scope, secret: r.secret, value: r.secret ? MASK : r.value, capturedAt: r.capturedAt }));
    },
    clearRun() { memory.clear(); },
    clearAll() {
      for (const r of [...memory.values(), ...Object.values(load())]) if (r.ref && secrets) secrets.delete(r.ref);
      memory.clear();
      if (file && storage) storage.writeJson(file, {});
    },
  };
}

/** The saved rules. A missing or damaged file gives an empty list. */
function loadRules(file, storage) {
  try {
    const data = storage.readJson(file);
    return Array.isArray(data) ? data.filter((rule) => rule && typeof rule.id === 'string' && NAME.test(String(rule.name))) : [];
  } catch { return []; }
}

function saveRules(file, storage, rules) { storage.writeJson(file, rules); }

module.exports = { loadRules, saveRules, validateRule, extractValue, applyRules, createCaptureStore, parsePath, MASK, SOURCES, SCOPES };
