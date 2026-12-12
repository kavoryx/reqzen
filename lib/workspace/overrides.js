// The user's edits to scanned operations (step S67). A scan regenerates operations from code, so edits are kept apart, keyed by
// operation identity (lib/operationIdentity.js), and applied on top. Each edit remembers `base`: what the scan said when the user made
// it. That is what lets a later rescan tell "you changed it", "the code changed it" and "both changed it" apart.
const { keyOf } = require('../operationIdentity');

const FIELD = /^(summary|description|customFields\.[A-Za-z][A-Za-z0-9_-]{0,39})$/;
const MAX_VALUE = 1000;

const equal = (a, b) => (a ?? null) === (b ?? null);

/** The value of an editable field on an operation, or null when it has none. */
function fieldValue(operation, field) {
  if (field.startsWith('customFields.')) {
    const bag = operation.customFields;
    const v = bag && typeof bag === 'object' ? bag[field.slice('customFields.'.length)] : undefined;
    return typeof v === 'string' && v !== '' ? v : null;
  }
  const v = operation[field];
  return typeof v === 'string' && v !== '' ? v : null;
}

/** A copy of the operation with one edit applied. A null value clears the field. */
function setField(operation, field, value) {
  const copy = { ...operation };
  if (field.startsWith('customFields.')) {
    const key = field.slice('customFields.'.length);
    const bag = { ...(operation.customFields || {}) };
    if (value === null) delete bag[key]; else bag[key] = value;
    copy.customFields = bag;
  } else if (value === null) delete copy[field]; else copy[field] = value;
  return copy;
}

/** A copy of the operation with every edit of the override applied. */
function apply(operation, override) {
  let out = operation;
  for (const [field, edit] of Object.entries((override && override.edits) || {})) out = setField(out, field, edit.value);
  return out;
}

/** Records or changes one edit. An edit that matches the scan is not an edit, and an override with no edits is removed. Returns a new list. */
function edit(overrides, operation, field, value) {
  if (!FIELD.test(field)) throw new Error(`"${field}" cannot be edited.`);
  if (value !== null && (typeof value !== 'string' || value.length > MAX_VALUE)) throw new Error('The value must be text of at most 1,000 characters.');
  const identity = keyOf(operation);
  const current = overrides.find((o) => o.identity === identity);
  const base = current && field in current.edits ? current.edits[field].base : fieldValue(operation, field);
  const edits = { ...(current ? current.edits : {}) };
  if (equal(value, base)) delete edits[field]; else edits[field] = { value, base };
  const rest = overrides.filter((o) => o.identity !== identity);
  return Object.keys(edits).length ? [...rest, { identity, operationId: operation.operationId, edits }] : rest;
}

module.exports = { FIELD, fieldValue, setField, apply, edit, equal };
