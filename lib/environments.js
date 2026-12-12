// The environments a user adds in the app. Kept in the app's own data folder on this computer, never in a snapshot.
const crypto = require('crypto');
const storage = require('./storage');
const fs = require('fs');

const MAX_USER_ENVIRONMENTS = 50;

/** Checks one environment and returns the cleaned values. `taken` lists every existing name and id. */
function validate(input, taken, selfId) {
  const problems = [];
  const name = String((input && input.name) || '').trim();
  if (!name) problems.push('Name is required.');
  if (name.length > 80) problems.push('Name must be 80 characters or fewer.');
  if (name && taken.some((t) => t.id !== selfId && t.name.toLowerCase() === name.toLowerCase())) {
    problems.push('An environment with this name already exists.');
  }

  let baseUrl = '';
  let url = null;
  try {
    url = new URL(String((input && input.baseUrl) || '').trim());
  } catch {
    problems.push('The address is not a valid URL. Example: https://host.example.com or http://localhost:3000');
  }
  if (url) {
    if (!['https:', 'http:'].includes(url.protocol)) problems.push('The address must use http:// or https://.');
    if (url.username || url.password) problems.push('The address must not contain a user name or password.');
    if (url.search || url.hash) problems.push('The address must not contain a query or fragment.');
    if (url.pathname !== '/' && url.pathname !== '') problems.push('Enter only the host part, for example https://host.example.com or http://localhost:3000.');
    baseUrl = url.origin;
  }
  // Optional per-environment safety options. They are kept only when the caller states them, so an edit that does
  // not mention them leaves the saved values alone (the merge in env:save spreads the old record first).
  const options = {};
  for (const key of ['trustPlainHttp', 'allowInvalidCertificate']) {
    if (input && typeof input[key] === 'boolean') options[key] = input[key];
  }
  // Network options (S57): a manual proxy address, a bypass list, and the id of a saved client certificate. An empty string clears one.
  for (const [key, max] of [['proxyUrl', 500], ['noProxy', 500], ['clientCertificateId', 100]]) {
    if (input && typeof input[key] === 'string') {
      const text = input[key].trim().slice(0, max);
      if (key === 'proxyUrl' && text !== '' && !require('./network/proxy').parseProxyUrl(text)) problems.push('The proxy address must look like http://host:8080.');
      else options[key] = text;
    }
  }
  return {
    problems,
    value: { name, baseUrl, production: !!(input && input.production), enabled: !(input && input.enabled === false), ...options },
  };
}

/** Reads the saved list. A missing or damaged file gives an empty list rather than an error. */
function load(file) {
  try {
    const data = storage.readJson(file);
    return Array.isArray(data) ? data.filter((e) => e && typeof e.id === 'string' && typeof e.name === 'string') : [];
  } catch {
    return [];
  }
}

function save(file, list) {
  fs.mkdirSync(require('path').dirname(file), { recursive: true });
  storage.writeJson(file, list);
}

function newId() {
  return `yours:${crypto.randomUUID()}`;
}

function reorder(list, ids) {
  if (!Array.isArray(ids) || new Set(ids).size !== ids.length) throw new Error('Environment order contains duplicate IDs.');
  const rows = Array.isArray(list) ? list : [];
  const byId = new Map(rows.map((item) => [item.environmentId || item.id, item]));
  if (ids.some((id) => typeof id !== 'string' || !byId.has(id))) throw new Error('Environment order contains an unknown ID.');
  const reordered = ids.map((id) => byId.get(id));
  const known = new Set(ids);
  return [...reordered, ...rows.filter((item) => !known.has(item.environmentId || item.id))];
}

function loadOrder(file) {
  try {
    const data = storage.readJson(file);
    return data && data.schemaVersion === 1 && Array.isArray(data.ids)
      ? [...new Set(data.ids.filter((id) => typeof id === 'string'))]
      : [];
  } catch {
    return [];
  }
}

function saveOrder(file, ids) {
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string') || new Set(ids).size !== ids.length) {
    throw new Error('Environment order is invalid.');
  }
  storage.writeJson(file, { schemaVersion: 1, ids });
  return ids.slice();
}

/** Reads the saved address overrides for built-in (snapshot) environments: { environmentId: { baseUrl } }. */
function loadOverrides(file) {
  try {
    const data = storage.readJson(file);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
    const out = {};
    for (const [id, v] of Object.entries(data)) {
      if (v && typeof v.baseUrl === 'string') out[id] = { baseUrl: v.baseUrl };
    }
    return out;
  } catch {
    return {};
  }
}

function saveOverrides(file, overrides) {
  fs.mkdirSync(require('path').dirname(file), { recursive: true });
  storage.writeJson(file, overrides);
}

/**
 * Snapshot environments first, then the user's, in the same shape the snapshot uses. An address override replaces the
 * snapshot's default host for that environment only; the name, production flag and on/off state stay as the snapshot has them.
 */
function mergeEnvironments(snapshotEnvs, yours, overrides) {
  const snap = (snapshotEnvs || []).map((e) => {
    const o = overrides && overrides[e.environmentId];
    return o
      ? { ...e, baseUrl: o.baseUrl, yours: false, overridden: true, snapshotBaseUrl: e.baseUrl }
      : { ...e, yours: false, overridden: false };
  });
  const own = yours.map((e) => ({
    environmentId: e.id, name: e.name, production: e.production === true, enabled: e.enabled !== false, baseUrl: e.baseUrl, yours: true,
    ...(e.trustPlainHttp === true ? { trustPlainHttp: true } : {}),
    ...(e.allowInvalidCertificate === true ? { allowInvalidCertificate: true } : {}),
    ...['proxyUrl', 'noProxy', 'clientCertificateId'].reduce((o, k) => (typeof e[k] === 'string' && e[k] !== '' ? { ...o, [k]: e[k] } : o), {}),
  }));
  return [...snap, ...own];
}

module.exports = { validate, load, save, newId, reorder, loadOrder, saveOrder, loadOverrides, saveOverrides, mergeEnvironments, MAX_USER_ENVIRONMENTS };
