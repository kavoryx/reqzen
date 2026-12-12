// The workspace folder format (step S67, doc 14 §4): plain files that a person can read, review and keep in version control.
//
//   workspace.json                  name, id, schema version, defaults
//   environments/<name>.json        one environment; variable values that are secrets are left out
//   requests/<folder>/<slug>.request.json
//   flows/<slug>.flow.json
//   overrides/<name>.json           the user's edits to scanned operations, keyed by operation identity
//   .reqzen-ignore                  patterns that are never written
//
// Output is deterministic: keys sorted, one property per line, a trailing newline, collections in a fixed order. Saving twice
// without a change gives the same bytes, and changing one request changes only that request's file.

const SCHEMA = 1;
const KINDS = { workspace: 'workspace', environment: 'environment', request: 'request', flow: 'flow', override: 'override' };
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_FILES = 5000;

/** The same value with every object's keys in sorted order, so equal data always prints the same way. */
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) if (value[key] !== undefined) out[key] = canonical(value[key]);
    return out;
  }
  return value;
}

/** Sorted keys, two-space indent (one property per line), LF line ends, one trailing newline. */
function stringify(value) {
  return `${JSON.stringify(canonical(value), null, 2)}\n`;
}

/** A file-name-safe name: lower case letters and digits joined by single hyphens. Never empty, never a dot-name. */
function slug(text, fallback = 'untitled') {
  const s = String(text == null ? '' : text).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/g, '');
  return s || fallback;
}

/**
 * Gives every item a unique file name stem. The first of two equal names keeps the plain name; later ones get -2, -3. The order of `items`
 * decides, so callers sort first (by a stable key) and the same data always gets the same names.
 */
function uniqueStems(items, nameOf, fallback) {
  const used = new Map();
  return items.map((item) => {
    const base = slug(nameOf(item), fallback);
    const n = (used.get(base) || 0) + 1;
    used.set(base, n);
    return n === 1 ? base : `${base}-${n}`;
  });
}

/** Sorts by one or more keys, as text, so the order never depends on how the data was stored. */
function sortBy(list, ...keys) {
  const key = (item) => keys.map((k) => String(typeof k === 'function' ? k(item) : item[k] ?? '')).join('\u0000');
  return [...list].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

module.exports = { SCHEMA, KINDS, MAX_FILE_BYTES, MAX_FILES, canonical, stringify, slug, uniqueStems, sortBy };
