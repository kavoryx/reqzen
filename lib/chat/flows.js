// Saved chat flows (step S39, doc 07). An approved plan becomes a reusable, parameterised flow.
//
//   fromPlan(plan, { name, parameterize }) -> flow           literal inputs become parameters only for the ones listed
//   instantiate(flow, values)              -> { steps, confirm }   input for planner.plan; bindings are re-confirmed because the
//                                                                  user already confirmed them when the flow was saved
//   createStore(file)                      -> { list, get, save, rename, remove }
//
// A flow keeps operation ids, purposes, literal values, parameter names and binding expressions. It never keeps tokens, response
// data, the environment or a digest: running a flow builds a NEW plan for the environment chosen at that moment, with a fresh digest,
// and goes through the approval step again, so an old approval can never be reused.

const crypto = require('node:crypto');
const storage = require('../storage');

const MAX_FLOWS = 50;
const MAX_STEPS = 12;
const MAX_NAME = 80;
const NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

class FlowError extends Error { constructor(code, message) { super(message); this.name = 'FlowError'; this.code = code; } }

const cleanName = (value) => String(value == null ? '' : value).replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);

/**
 * @param plan   a plan result from planner.plan (steps with inputs)
 * @param options { name, parameterize: [{ stepId, input, name?, label? }] }
 */
function fromPlan(plan, { name, parameterize = [] } = {}) {
  const flowName = cleanName(name);
  if (!flowName) throw new FlowError('E_FLOW_NAME', 'Give the flow a name.');
  if (!plan || !Array.isArray(plan.steps) || plan.steps.length === 0) throw new FlowError('E_FLOW_PLAN', 'There is no plan to save.');
  if (plan.steps.length > MAX_STEPS) throw new FlowError('E_FLOW_PLAN', `A flow can have at most ${MAX_STEPS} steps.`);
  const wanted = new Map((Array.isArray(parameterize) ? parameterize : []).filter(isObject).map((p) => [`${p.stepId}.${p.input}`, p]));
  const parameters = [];
  const used = new Set();
  const steps = plan.steps.map((step) => {
    const inputs = {};
    for (const [input, value] of Object.entries(step.inputs || {})) {
      if (value.source === 'user' || value.source === 'default') {
        const want = wanted.get(`${step.id}.${input}`);
        if (want) {
          let param = String(want.name || input).replace(/[^A-Za-z0-9_]/g, '_');
          if (!NAME.test(param)) param = `p_${param}`.slice(0, 40);
          let unique = param; let n = 2;
          while (used.has(unique)) unique = `${param}${n++}`;
          used.add(unique);
          parameters.push({ name: unique, label: cleanName(want.label || input), stepId: step.id, input, default: value.value });
          inputs[input] = { kind: 'parameter', param: unique };
        } else inputs[input] = { kind: 'literal', value: value.value };
      } else if (value.source === 'binding') {
        inputs[input] = { kind: 'binding', expr: String(value.expr) };
      }
      // A proposed or missing input is not saved: the flow would otherwise rely on something the user never confirmed.
    }
    return { id: step.id, operationId: step.operationId, purpose: cleanName(step.purpose).slice(0, 300), inputs };
  });
  for (const key of wanted.keys()) {
    if (!parameters.some((p) => `${p.stepId}.${p.input}` === key)) throw new FlowError('E_FLOW_PARAM', `${key} is not a literal input of this plan, so it cannot become a parameter.`);
  }
  return { name: flowName, steps, parameters };
}

/** Values for each parameter (falling back to its default). Throws for a parameter with no value. */
function resolveValues(flow, values = {}) {
  const out = {};
  for (const p of flow.parameters || []) {
    const given = Object.prototype.hasOwnProperty.call(values, p.name) ? values[p.name] : p.default;
    if (given === undefined || given === null || String(given) === '') throw new FlowError('E_FLOW_VALUE', `Enter a value for ${p.label || p.name}.`);
    out[p.name] = String(given);
  }
  return out;
}

function instantiate(flow, values = {}) {
  if (!flow || !Array.isArray(flow.steps) || flow.steps.length === 0) throw new FlowError('E_FLOW_PLAN', 'This flow has no steps.');
  const resolved = resolveValues(flow, values);
  const confirm = [];
  const steps = flow.steps.map((step) => {
    const inputs = {};
    for (const [input, v] of Object.entries(step.inputs || {})) {
      if (v.kind === 'literal') inputs[input] = v.value;
      else if (v.kind === 'parameter') inputs[input] = resolved[v.param];
      else if (v.kind === 'binding') confirm.push(`${step.id}.${input}`);
    }
    return { id: step.id, operationId: step.operationId, purpose: step.purpose, inputs };
  });
  return { steps, confirm };
}

const validFlow = (f) => isObject(f) && typeof f.id === 'string' && typeof f.name === 'string' && Array.isArray(f.steps) && Array.isArray(f.parameters);

function createStore(file, { now = () => Date.now(), newId = () => `flow-${crypto.randomBytes(6).toString('hex')}` } = {}) {
  const read = () => {
    let data;
    try { data = storage.readJson(file); } catch { data = null; }
    const flows = data && Array.isArray(data.flows) ? data.flows.filter(validFlow) : [];
    return flows;
  };
  const write = (flows) => storage.writeJson(file, { version: 1, flows });
  const summary = (f) => ({ id: f.id, name: f.name, steps: f.steps.length, parameters: f.parameters.map((p) => ({ name: p.name, label: p.label, default: p.default })), updatedAt: f.updatedAt });
  return {
    list: () => read().sort((a, b) => b.updatedAt - a.updatedAt).map(summary),
    get: (id) => read().find((f) => f.id === id) || null,
    save(draft) {
      const flows = read();
      if (flows.length >= MAX_FLOWS) throw new FlowError('E_FLOW_LIMIT', `You can keep at most ${MAX_FLOWS} flows. Delete one first.`);
      if (flows.some((f) => f.name.toLowerCase() === draft.name.toLowerCase())) throw new FlowError('E_FLOW_NAME', `A flow named "${draft.name}" already exists.`);
      const flow = { id: newId(), createdAt: now(), updatedAt: now(), ...draft };
      write([...flows, flow]);
      return summary(flow);
    },
    rename(id, name) {
      const clean = cleanName(name);
      if (!clean) throw new FlowError('E_FLOW_NAME', 'Give the flow a name.');
      const flows = read();
      const flow = flows.find((f) => f.id === id);
      if (!flow) throw new FlowError('E_FLOW_MISSING', 'That flow no longer exists.');
      if (flows.some((f) => f.id !== id && f.name.toLowerCase() === clean.toLowerCase())) throw new FlowError('E_FLOW_NAME', `A flow named "${clean}" already exists.`);
      flow.name = clean; flow.updatedAt = now();
      write(flows);
      return summary(flow);
    },
    remove(id) {
      const flows = read();
      const next = flows.filter((f) => f.id !== id);
      if (next.length === flows.length) throw new FlowError('E_FLOW_MISSING', 'That flow no longer exists.');
      write(next);
    },
  };
}

module.exports = { fromPlan, instantiate, resolveValues, createStore, FlowError, MAX_FLOWS };
