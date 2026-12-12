// Dependency inference and runtime binding for chat plans (step S35, doc 07 section 7). Pure functions: no model, no network.
//
//   proposeBindings({ steps, operations })  which later input can be filled from which earlier response, scored, with reasons
//   topoSort(ids, edges)                    execution order, or the cycle that makes one impossible
//   checkParamValue(param, value)           a value fits the input's type, format and length
//   resolveStepInputs(step, context, ops)   at run time: evaluate each binding against the real responses, or say exactly what failed
//
// Nothing is guessed. An input that no earlier response can fill with enough confidence stays "needs input", and two equally good sources make
// it "ambiguous" so the user chooses. Bound values are data: they go only into the input slot they were bound to, never into a model prompt.

const expressions = require('./expressions');

const THRESHOLD = 0.6;
const AMBIGUITY_MARGIN = 0.1;
const DEFAULT_MAX_VALUE = expressions.DEFAULT_MAX_VALUE;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const stem = (s) => (s.length > 3 && s.endsWith('ies') ? `${s.slice(0, -3)}y` : s.length > 3 && s.endsWith('s') && !s.endsWith('ss') ? s.slice(0, -1) : s);
const tokens = (s) => String(s || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(stem);

/** A field as { name, type, format }, from a plain name or an object. */
function fieldsOf(op) {
  return (op.responseFields || []).map((f) => (typeof f === 'string' ? { name: f } : f && typeof f.name === 'string' ? f : null)).filter(Boolean);
}

/**
 * What the producer is "about": operation.resource; for GraphQL the first word of its field (categories, itemsByRegion -> item);
 * else the second part of its id (shop.orders.get -> order), else its first path segment.
 */
function resourceOf(op) {
  if (typeof op.resource === 'string' && op.resource) return stem(norm(op.resource));
  if (op.protocol === 'graphql') {
    const field = op.field || String(op.operationId || '').split('.').pop();
    const first = tokens(field)[0];
    if (first) return stem(first);
  }
  const part = String(op.operationId || '').split('.')[1];
  if (part && !['gql', 'graphql', 'q', 'm', 'query', 'mutation', 'rest', 'api'].includes(part)) return stem(norm(part));
  const segment = String(op.path || '').split('/').filter((s) => s && !/^(?:v\d+|api|rest)$/i.test(s) && !/[{}]/.test(s))[0];
  return segment ? stem(norm(segment)) : '';
}

function nameScore(inputName, field, producer) {
  const n = norm(inputName), f = norm(field);
  if (!n || !f) return { score: 0, why: '' };
  if (n === f) return { score: 1, why: `${field} has the same name` };
  if (f === 'id' && n.length > 2 && n.endsWith('id')) {
    const base = stem(n.slice(0, -2));
    const resource = resourceOf(producer);
    if (resource && base === resource) return { score: 0.92, why: `${inputName} is the ${resource} id` };
    if (resource && base.length >= 3 && (resource.endsWith(base) || base.endsWith(resource))) return { score: 0.7, why: `${inputName} looks like the ${resource} id` };
    return { score: 0, why: '' };
  }
  const a = new Set(tokens(inputName)), b = new Set(tokens(field));
  const common = [...a].filter((t) => b.has(t)).length;
  const jaccard = common / (a.size + b.size - common || 1);
  return jaccard >= 0.5 ? { score: 0.6 * jaccard + 0.3 * (jaccard === 1 ? 1 : 0), why: `${field} has similar words` } : { score: 0, why: '' };
}

/** 1 compatible, 0 incompatible, 0.5 not enough information. */
function typeCompat(param, field) {
  const a = param.type, b = field.type;
  const fa = param.format, fb = field.format;
  if (fa && fb && fa !== fb) return 0;
  if (!a || !b) return 0.5;
  const numeric = (t) => ['integer', 'number', 'int', 'long', 'float', 'double'].includes(t);
  if (a === b || (numeric(a) && numeric(b))) return 1;
  return 0;
}

/** The path inside a response to a producer's value, with a [0] selector when it returns a list. */
function expressionFor(producer, stepId, field) {
  const prefix = typeof producer.responsePath === 'string' && producer.responsePath !== ''
    ? producer.responsePath.split('.').map((p) => `.${p}`).join('')
    : (producer.protocol === 'graphql' ? `.data.${producer.field || String(producer.operationId).split('.').pop()}` : '');
  const list = producer.returns === 'list';
  return `{{steps.${stepId}.response.body${prefix}${list ? '[0]' : ''}.${field}}}`;
}

/**
 * steps: [{ id, operationId, inputs?: { name: value } }]; operations: Map(operationId -> operation).
 * Returns { bindings[], ambiguous[], needsInput[], rejected[] } where
 *   binding   { stepId, input, from: { stepId, field }, expr, score, why[] }
 *   ambiguous { stepId, input, candidates: [{ stepId, field, score }] }
 *   needsInput{ stepId, input }
 *   rejected  { stepId, input, from, reason }   (a candidate that failed on type or format)
 */
function proposeBindings({ steps, operations }) {
  const out = { bindings: [], ambiguous: [], needsInput: [], rejected: [] };
  for (const step of steps) {
    const op = operations.get(step.operationId);
    if (!op) continue;
    const given = step.inputs && typeof step.inputs === 'object' ? step.inputs : {};
    for (const param of (op.params || []).filter((p) => p.required)) {
      if (Object.prototype.hasOwnProperty.call(given, param.name) || param.default !== undefined) continue;
      const options = [];
      for (const other of steps) {
        if (other.id === step.id) continue;
        const producer = operations.get(other.operationId);
        if (!producer) continue;
        for (const field of fieldsOf(producer)) {
          const name = nameScore(param.name, field.name, producer);
          if (name.score <= 0) continue;
          const type = typeCompat(param, field);
          if (type === 0) { out.rejected.push({ stepId: step.id, input: param.name, from: { stepId: other.id, field: field.name }, reason: `type mismatch: ${param.name} is ${param.type || param.format}, ${field.name} is ${field.type || field.format}` }); continue; }
          const cardinality = producer.returns === 'list' ? 0.9 : 1;
          const score = Math.round(((0.8 * name.score) + (0.1 * type) + (0.1 * cardinality)) * 10000) / 10000;
          if (score >= THRESHOLD) options.push({ stepId: other.id, field: field.name, score, why: [name.why, producer.returns === 'list' ? 'first item of the list' : ''].filter(Boolean), producer });
        }
      }
      options.sort((a, b) => b.score - a.score || a.stepId.localeCompare(b.stepId));
      if (options.length === 0) { out.needsInput.push({ stepId: step.id, input: param.name }); continue; }
      let [best, next] = options;
      // Several earlier steps about the same thing (list customers, then get one customer): the nearest one before this step is the one meant.
      const consumerIndex = steps.findIndex((x) => x.id === step.id);
      const close = options.filter((o) => best.score - o.score < AMBIGUITY_MARGIN && o.field === best.field);
      if (close.length > 1 && close.every((o) => resourceOf(o.producer) === resourceOf(best.producer) && steps.findIndex((x) => x.id === o.stepId) < consumerIndex)) {
        best = close.reduce((a, b) => (steps.findIndex((x) => x.id === b.stepId) > steps.findIndex((x) => x.id === a.stepId) ? b : a));
        best = { ...best, why: [...best.why, 'the latest earlier step about it'] };
        next = undefined;
      }
      if (next && next.stepId !== best.stepId && best.score - next.score < AMBIGUITY_MARGIN) {
        out.ambiguous.push({ stepId: step.id, input: param.name, candidates: options.filter((o) => best.score - o.score < AMBIGUITY_MARGIN).map(({ stepId, field, score }) => ({ stepId, field, score })) });
        continue;
      }
      out.bindings.push({ stepId: step.id, input: param.name, from: { stepId: best.stepId, field: best.field }, expr: expressionFor(best.producer, best.stepId, best.field), score: best.score, why: best.why });
    }
  }
  return out;
}

/**
 * Kahn's algorithm, stable on the order the ids were given. edges: [{ from, to }] meaning `from` must run before `to`.
 * Returns { order } or { cycle: [ids...], explanation }.
 */
function topoSort(ids, edges) {
  const incoming = new Map(ids.map((id) => [id, new Set()]));
  const outgoing = new Map(ids.map((id) => [id, new Set()]));
  for (const { from, to } of edges) {
    if (!incoming.has(from) || !incoming.has(to) || from === to) continue;
    incoming.get(to).add(from);
    outgoing.get(from).add(to);
  }
  const order = [];
  const ready = ids.filter((id) => incoming.get(id).size === 0);
  while (ready.length) {
    ready.sort((a, b) => ids.indexOf(a) - ids.indexOf(b));
    const id = ready.shift();
    order.push(id);
    for (const next of outgoing.get(id)) { incoming.get(next).delete(id); if (incoming.get(next).size === 0) ready.push(next); }
  }
  if (order.length === ids.length) return { order };
  const stuck = ids.filter((id) => !order.includes(id));
  const cycle = findCycle(stuck, incoming);
  return { cycle, explanation: `These steps wait for each other, so none can run first: ${[...cycle, cycle[0]].join(' -> ')}. Remove or change one of the bound values.` };
}

function findCycle(stuck, incoming) {
  const start = stuck[0];
  const seen = new Map();
  let current = start;
  const path = [];
  while (!seen.has(current)) {
    seen.set(current, path.length);
    path.push(current);
    current = [...incoming.get(current)].find((id) => stuck.includes(id));
    if (current === undefined) return stuck;
  }
  return path.slice(seen.get(current));
}

/** Checks a value against the input's declared type, format and length. Returns the value, or throws ExpressionError. */
function checkParamValue(param, value, { maxValueLength = DEFAULT_MAX_VALUE } = {}) {
  const where = `${param.name}`;
  const checked = expressions.checkValue(value, { maxValueLength }, where);
  const type = String(param.type || '').toLowerCase();
  if (['integer', 'int', 'long'].includes(type)) {
    const n = typeof checked === 'number' ? checked : (/^-?\d+$/.test(String(checked)) ? Number(checked) : NaN);
    if (!Number.isInteger(n)) throw new expressions.ExpressionError('E_VALUE_TYPE', `${where} must be a whole number, but got ${shown(checked)}.`);
    return checked;
  }
  if (['number', 'float', 'double'].includes(type)) {
    const n = typeof checked === 'number' ? checked : (String(checked).trim() !== '' ? Number(checked) : NaN);
    if (!Number.isFinite(n)) throw new expressions.ExpressionError('E_VALUE_TYPE', `${where} must be a number, but got ${shown(checked)}.`);
    return checked;
  }
  if (type === 'boolean') {
    if (typeof checked !== 'boolean' && !['true', 'false'].includes(String(checked).toLowerCase())) throw new expressions.ExpressionError('E_VALUE_TYPE', `${where} must be true or false, but got ${shown(checked)}.`);
    return checked;
  }
  if (param.format === 'uuid' && !UUID.test(String(checked))) throw new expressions.ExpressionError('E_VALUE_TYPE', `${where} must be a UUID, but got ${shown(checked)}.`);
  return checked;
}

const shown = (v) => (typeof v === 'string' ? `"${v.length > 40 ? `${v.slice(0, 37)}...` : v}"` : String(v));

const RECOVERY = Object.freeze(['pick-another-path', 'enter-a-value', 'skip-step', 'abort']);

/**
 * At run time: values for one step's inputs. `context` is { steps: { s1: { response } }, inputs }. `op` is the step's operation.
 * Returns { ok: true, values } or { ok: false, input, code, message, expr, options } so the run can pause at step-failed and ask.
 */
function resolveStepInputs(step, context, op, { maxValueLength = DEFAULT_MAX_VALUE } = {}) {
  const params = new Map((op && op.params ? op.params : []).map((p) => [p.name, p]));
  const values = {};
  for (const [name, input] of Object.entries(step.inputs || {})) {
    const param = params.get(name) || { name };
    try {
      if (input.source === 'binding') {
        if (input.confirmed === false) return failure(name, 'E_NEEDS_INPUT', `${name} has a proposed value that was not confirmed.`, input.expr);
        values[name] = checkParamValue(param, expressions.evaluate(input.expr, context, { maxValueLength }), { maxValueLength });
      } else if (input.source === 'user' || input.source === 'default') {
        values[name] = checkParamValue(param, input.value, { maxValueLength });
      } else return failure(name, 'E_NEEDS_INPUT', `${name} still needs a value.`, input.expr);
    } catch (error) {
      if (error instanceof expressions.ExpressionError) return failure(name, error.code, error.message, input.expr);
      throw error;
    }
  }
  return { ok: true, values };
}

const failure = (input, code, message, expr) => ({ ok: false, input, code, message, expr: expr || '', options: [...RECOVERY] });

module.exports = { THRESHOLD, AMBIGUITY_MARGIN, RECOVERY, nameScore, typeCompat, resourceOf, expressionFor, proposeBindings, topoSort, checkParamValue, resolveStepInputs };
