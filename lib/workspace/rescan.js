// Connects the rescan merge to the app's snapshots (step S67). The one kind of user edit a snapshot holds today is custom fields;
// a fresh scan has none, so before this a rescan lost them. `carryOver` puts them back and says what happened.
const { keyOf } = require('../operationIdentity');
const { mergeRescan } = require('./mergeRescan');

/** Custom-field values on operations, as overrides. A scan carries none, so their base is empty. */
function overridesFromOperations(operations) {
  const out = [];
  for (const op of operations || []) {
    const fields = op.customFields && typeof op.customFields === 'object' ? Object.entries(op.customFields).filter(([, v]) => typeof v === 'string' && v !== '') : [];
    if (fields.length) out.push({ identity: keyOf(op), operationId: op.operationId, edits: Object.fromEntries(fields.map(([k, value]) => [`customFields.${k}`, { value, base: null }])) });
  }
  return out;
}

/**
 * @param {object} fresh     the new scan, a parsed snapshot
 * @param {object|null} previous the snapshot that was open before it
 * @returns {{ snapshot: object, report: object } | null}  null when there is nothing to carry over
 * Only operations of services that are in both scans are considered, so scanning a different project never drags the old one in.
 */
function carryOver(fresh, previous) {
  if (!fresh || !Array.isArray(fresh.operations) || !previous || !Array.isArray(previous.operations)) return null;
  const services = new Set(fresh.operations.map((o) => o.serviceName));
  const before = previous.operations.filter((o) => services.has(o.serviceName));
  const overrides = overridesFromOperations(before);
  if (!overrides.length) return null;
  const merged = mergeRescan({ scanned: fresh.operations, previous: before, overrides, orphans: 'edited' });
  const snapshot = { ...fresh, operations: merged.operations };
  for (const key of ['customFieldDefinitions', 'apiFieldDefinitions']) if (previous[key] && fresh[key] === undefined) snapshot[key] = previous[key];
  return { snapshot, report: merged.report };
}

module.exports = { overridesFromOperations, carryOver };
