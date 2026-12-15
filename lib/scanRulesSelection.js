// Remembers which scan rule preset the user picked, for REST rules and for GraphQL rules, so Settings shows the same
// choice the next time it opens and a scan can say which rules it used.
//
// The rule sets themselves live in scan-rules.json (REST) and graphql-rules.json (GraphQL). This small file only holds
// the choice: { version: 1, last: "http" | "graphql", http: { presetId }, graphql: { presetId } }.
// A saved set that no longer equals its preset (the user edited it) is reported as "modified", never silently reset.
const fs = require('fs');
const path = require('path');
const storage = require('./storage');

const KINDS = ['http', 'graphql'];
const DEFAULT_PRESET = { http: 'spring', graphql: 'graphql-dgs' };

/** JSON text with the keys sorted, so two rule sets that differ only in key order compare equal. */
function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  return JSON.stringify(value === undefined ? null : value);
}

const sameRules = (a, b) => canonical(a) === canonical(b);

function emptySelection() {
  return { version: 1, last: 'http', exists: false, http: { presetId: '' }, graphql: { presetId: '' } };
}

function read(file) {
  const out = emptySelection();
  if (!file) return out;
  try {
    const data = storage.readJson(file);
    out.exists = Boolean(data);
    if (data && KINDS.includes(data.last)) out.last = data.last;
    for (const kind of KINDS) {
      const id = data && data[kind] && data[kind].presetId;
      if (typeof id === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(id)) out[kind].presetId = id;
    }
  } catch {
    // No saved choice yet, or the file is damaged: the choice is worked out from the saved rules instead.
  }
  return out;
}

function write(file, kind, presetId) {
  if (!file || !KINDS.includes(kind)) return emptySelection();
  const current = read(file);
  current[kind].presetId = typeof presetId === 'string' && /^[A-Za-z0-9_.:-]{1,120}$/.test(presetId) ? presetId : '';
  current.last = kind;
  const { exists, ...saved } = current;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  storage.writeJson(file, saved);
  return { ...saved, exists: true };
}

/**
 * What Settings should show for one kind of rules.
 *  - presetId: the preset the saved rules came from ("custom" when they match no preset)
 *  - modified: the saved rules differ from that preset
 *  - explicit: the user has saved a set of this kind (otherwise the built-in default is in use)
 */
function describe({ kind, saved, active, presets, remembered }) {
  const list = Array.isArray(presets) ? presets : [];
  const explicit = Boolean(saved);
  const exact = list.find((p) => sameRules(p.rules, active));
  if (exact) return { presetId: exact.id, name: exact.rules.name || exact.id, modified: false, explicit };
  const wanted = list.find((p) => p.id === remembered);
  if (explicit && wanted) return { presetId: wanted.id, name: wanted.rules.name || wanted.id, modified: true, explicit };
  return { presetId: explicit ? 'custom' : DEFAULT_PRESET[kind], name: (active && active.name) || '', modified: false, explicit };
}

module.exports = { read, write, describe, sameRules, canonical, DEFAULT_PRESET, KINDS };
