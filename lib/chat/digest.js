// Plan digest (step S36, doc 07 section 4, SEC-N01): a SHA-256 over the canonical form of everything the user approves, so an approval
// can only ever be used for exactly that plan. Any change to an input, a binding, the order, the environment or the API changes it.
//
// Canonical JSON: object keys sorted at every level, arrays keep their order, no whitespace, numbers as JSON writes them (-0 is 0),
// strings as JSON writes them. Values that cannot be written the same way twice (NaN, Infinity, functions, symbols, bigint, cycles,
// anything nested deeper than 32 levels) are refused rather than silently changed. `undefined` is treated as absent.
//
// What is hashed per step: its id, the API (id, and method, path, protocol, type when the catalog is given), what it depends on, and each input as
// its source plus either the literal value or the binding expression. Display-only fields (why, score, purpose) are not hashed.

const crypto = require('node:crypto');

const MAX_DEPTH = 32;
const VERSION = 1;

function canonicalize(value, depth = 0, seen = new Set()) {
  if (depth > MAX_DEPTH) throw new TypeError('The plan is nested too deeply to approve.');
  if (value === null) return 'null';
  switch (typeof value) {
    case 'string': return JSON.stringify(value);
    case 'boolean': return value ? 'true' : 'false';
    case 'number':
      if (!Number.isFinite(value)) throw new TypeError('The plan holds a number that is not finite.');
      return JSON.stringify(Object.is(value, -0) ? 0 : value);
    case 'undefined': return undefined;
    case 'object': break;
    default: throw new TypeError(`The plan holds a ${typeof value}, which cannot be approved.`);
  }
  if (seen.has(value)) throw new TypeError('The plan refers to itself.');
  seen.add(value);
  let out;
  if (Array.isArray(value)) {
    out = `[${value.map((v) => { const c = canonicalize(v, depth + 1, seen); return c === undefined ? 'null' : c; }).join(',')}]`;
  } else {
    const parts = [];
    for (const key of Object.keys(value).sort()) {
      const c = canonicalize(value[key], depth + 1, seen);
      if (c !== undefined) parts.push(`${JSON.stringify(key)}:${c}`);
    }
    out = `{${parts.join(',')}}`;
  }
  seen.delete(value);
  return out;
}

/** The part of a plan that is approved. `operations` is optional: Map(operationId -> operation) or an array of operations. */
function approvalForm(plan, operations) {
  if (!plan || typeof plan !== 'object' || !Array.isArray(plan.steps)) throw new TypeError('There is no plan to approve.');
  const byId = operations instanceof Map ? operations : new Map((Array.isArray(operations) ? operations : []).map((o) => [o.operationId, o]));
  return {
    v: VERSION,
    environmentId: String(plan.environmentId || ''),
    steps: plan.steps.map((step) => {
      const op = byId.get(step.operationId);
      const inputs = {};
      for (const [name, input] of Object.entries(step.inputs || {})) {
        const entry = { source: input.source };
        if (input.source === 'binding' || input.source === 'proposed') entry.expr = input.expr;
        else if (input.value !== undefined) entry.value = input.value;
        inputs[name] = entry;
      }
      const form = { id: step.id, operationId: step.operationId, dependsOn: [...(step.dependsOn || [])].sort(), inputs };
      if (op) form.api = { protocol: op.protocol || 'rest', method: String(op.method || '').toUpperCase(), path: op.path || '', type: op.operationType || '' };
      return form;
    }),
  };
}

/** The digest of a plan: 64 lowercase hex characters. */
function digest(plan, { operations } = {}) {
  return crypto.createHash('sha256').update(canonicalize(approvalForm(plan, operations)), 'utf8').digest('hex');
}

/** Whether `claimed` is the digest of this plan, compared in constant time. */
function verify(plan, claimed, { operations } = {}) {
  if (typeof claimed !== 'string' || !/^[a-f0-9]{64}$/.test(claimed)) return false;
  const actual = Buffer.from(digest(plan, { operations }), 'hex');
  const given = Buffer.from(claimed, 'hex');
  return actual.length === given.length && crypto.timingSafeEqual(actual, given);
}

module.exports = { VERSION, canonicalize, approvalForm, digest, verify };
