// A rescan that keeps what the user changed (step S67).
//
//   mergeRescan({ scanned, previous, overrides, orphans }) -> { operations, overrides, report }   (orphans: 'all' | 'edited')
//
// `scanned` is the fresh scan, `previous` the catalog before it, `overrides` the saved edits. For each edit, with `base` (the scan
// when the user edited), `mine` (the edit) and `theirs` (the new scan):
//   theirs = base                     the code did not change it: your edit stays, nothing to say.
//   theirs = mine                     the code now says what you said: the edit is redundant and is dropped ("converged").
//   otherwise                         both changed it: your edit wins and is listed as a conflict once (its base moves to the new scan).
// Operations that vanished from code stay, marked `orphaned`, until the user removes them.
const { keyOf } = require('../operationIdentity');
const overridesLib = require('./overrides');

const stable = (value) => (Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, stable(value[k])])) : value);
const same = (a, b) => JSON.stringify(stable(a)) === JSON.stringify(stable(b));
const IGNORED_KEYS = new Set(['customFields', 'orphaned']);

/** The top-level keys whose values differ between two scans of the same operation, leaving out fields the user can edit. */
function codeChanges(before, after, editedFields) {
  const skip = new Set([...IGNORED_KEYS, ...editedFields.filter((f) => !f.includes('.'))]);
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((k) => !skip.has(k)).sort();
  return keys.filter((k) => !same(before[k], after[k]));
}

function mergeRescan({ scanned = [], previous = [], overrides = [], orphans = 'all' }) {
  const byIdentity = new Map(scanned.map((op) => [keyOf(op), op]));
  const previousByIdentity = new Map(previous.map((op) => [keyOf(op), op]));
  const report = { added: [], orphaned: [], conflicts: [], converged: [], codeChanged: [], preserved: 0 };
  const nextOverrides = [];
  const overrideByIdentity = new Map(overrides.map((o) => [o.identity, o]));

  const operations = scanned.map((fresh) => {
    const identity = keyOf(fresh);
    const old = previousByIdentity.get(identity);
    if (!old) report.added.push({ identity, operationId: fresh.operationId });
    const override = overrideByIdentity.get(identity);
    const kept = {};
    if (override) {
      for (const [field, e] of Object.entries(override.edits)) {
        const theirs = overridesLib.fieldValue(fresh, field);
        if (overridesLib.equal(theirs, e.base)) { kept[field] = e; report.preserved += 1; continue; }
        if (overridesLib.equal(theirs, e.value)) { report.converged.push({ identity, field, value: theirs }); continue; }
        report.conflicts.push({ identity, operationId: fresh.operationId, field, base: e.base, mine: e.value, theirs });
        kept[field] = { value: e.value, base: theirs };
      }
      if (Object.keys(kept).length) nextOverrides.push({ ...override, operationId: fresh.operationId, edits: kept });
    }
    if (old) {
      const fields = codeChanges(old, fresh, override ? Object.keys(override.edits) : []);
      if (fields.length) report.codeChanged.push({ identity, operationId: fresh.operationId, fields });
    }
    return override ? overridesLib.apply(fresh, { edits: kept }) : fresh;
  });

  // Operations that are gone from the code stay, marked, together with any edits made to them.
  const kept = [];
  for (const old of previous) {
    const identity = keyOf(old);
    if (byIdentity.has(identity)) continue;
    // 'edited' keeps only the vanished operations that carry the user's edits; everything else goes, as it always did.
    if (orphans === 'edited' && !overrideByIdentity.has(identity)) continue;
    kept.push({ ...old, orphaned: true });
    if (!old.orphaned) report.orphaned.push({ identity, operationId: old.operationId });
    const override = overrideByIdentity.get(identity);
    if (override) nextOverrides.push(override);
  }
  // An override that matches nothing at all (not in the scan, not in the previous catalog) is kept: the operation may come back.
  for (const o of overrides) if (!byIdentity.has(o.identity) && !previousByIdentity.has(o.identity)) nextOverrides.push(o);
  return { operations: [...operations, ...kept], overrides: nextOverrides.sort((a, b) => (a.identity < b.identity ? -1 : 1)), report };
}

/** Removes orphaned operations (all of them, or those with the given identities) and their edits. */
function removeOrphans(operations, overrides, identities) {
  const only = identities ? new Set(identities) : null;
  const gone = new Set(operations.filter((o) => o.orphaned && (!only || only.has(keyOf(o)))).map((o) => keyOf(o)));
  return { operations: operations.filter((o) => !gone.has(keyOf(o)) || !o.orphaned), overrides: overrides.filter((o) => !gone.has(o.identity)), removed: [...gone].sort() };
}

module.exports = { mergeRescan, removeOrphans, codeChanges };
