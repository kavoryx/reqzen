// The last live schema fetched per service and environment (step S31), kept so the next fetch can report what changed since.
// Stored on this computer in userData; holds type and field names only, never tokens or response data.
const storage = require('../storage');

const MAX_ENTRIES = 20;

function load(file) {
  try {
    const raw = storage.readJson(file);
    return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  } catch {
    return {};
  }
}

function get(file, key) {
  const entry = load(file)[key];
  return entry && entry.schema && entry.schema.types ? entry : null;
}

/** Stores one entry and drops the oldest beyond MAX_ENTRIES. */
function put(file, key, schema, fetchedAt) {
  const all = load(file);
  all[key] = { fetchedAt, schema };
  const keys = Object.keys(all).sort((a, b) => String(all[b].fetchedAt).localeCompare(String(all[a].fetchedAt)));
  for (const extra of keys.slice(MAX_ENTRIES)) delete all[extra];
  storage.writeJson(file, all);
}

module.exports = { get, put, MAX_ENTRIES };
