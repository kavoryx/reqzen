// Checks every IPC payload before its handler runs (SEC-A03 / S14). A schema is a plain object built with the helpers below.
// Invalid payloads throw { code: 'E_INVALID_PAYLOAD', channel, issues } and never echo the payload.

const { AppError } = require('../errors/AppError');

const MAX_JSON_BYTES = 1024 * 1024; // default cap for any payload; larger channels set their own `maxBytes`

const s = {
  none: () => ({ kind: 'none' }),
  string: (o = {}) => ({ kind: 'string', max: 1000, ...o }),
  id: () => ({ kind: 'string', max: 300, min: 1 }),
  bool: () => ({ kind: 'bool' }),
  number: (o = {}) => ({ kind: 'number', ...o }),
  enum: (values) => ({ kind: 'enum', values }),
  array: (item, o = {}) => ({ kind: 'array', item, max: 1000, ...o }),
  /** Fields are { name: schema }. Unknown keys are rejected unless `open: true`. Mark optional fields with `optional(schema)`. */
  object: (fields, o = {}) => ({ kind: 'object', fields, ...o }),
  /** Any JSON value, limited only by size. For payloads that carry user documents, validated deeper by their own module. */
  any: (o = {}) => ({ kind: 'any', ...o }),
  optional: (schema) => ({ ...schema, optional: true }),
};

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function check(schema, value, path, issues, depth = 0) {
  if (depth > 12) { issues.push(`${path}: nested too deeply`); return; }
  if (value === undefined || value === null) {
    if (schema.kind === 'none' || schema.optional) return;
    issues.push(`${path}: required`);
    return;
  }
  switch (schema.kind) {
    case 'none': issues.push(`${path}: no value expected`); return;
    case 'string':
      if (typeof value !== 'string') issues.push(`${path}: must be text`);
      else if (value.length > schema.max) issues.push(`${path}: too long`);
      else if (schema.min && value.length < schema.min) issues.push(`${path}: required`);
      return;
    case 'bool': if (typeof value !== 'boolean') issues.push(`${path}: must be true or false`); return;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) issues.push(`${path}: must be a number`);
      else if ((schema.min !== undefined && value < schema.min) || (schema.max !== undefined && value > schema.max)) issues.push(`${path}: out of range`);
      return;
    case 'enum': if (!schema.values.includes(value)) issues.push(`${path}: not an allowed value`); return;
    case 'array':
      if (!Array.isArray(value)) issues.push(`${path}: must be a list`);
      else if (value.length > schema.max) issues.push(`${path}: too many items`);
      else value.forEach((item, i) => check(schema.item, item, `${path}[${i}]`, issues, depth + 1));
      return;
    case 'object':
      if (!isPlain(value)) { issues.push(`${path}: must be an object`); return; }
      for (const [name, field] of Object.entries(schema.fields)) check(field, value[name], `${path}.${name}`, issues, depth + 1);
      if (!schema.open) for (const name of Object.keys(value)) if (!(name in schema.fields)) issues.push(`${path}.${name}: not expected`);
      return;
    case 'any': return;
    default: issues.push(`${path}: unknown schema`);
  }
}

function sizeOf(value) {
  try { return Buffer.byteLength(JSON.stringify(value) ?? '', 'utf8'); } catch { return Infinity; }
}

/** @returns {string[]} the problems found; empty when the payload is valid */
function validatePayload(schema, payload) {
  const issues = [];
  const limit = schema.maxBytes || MAX_JSON_BYTES;
  if (payload !== undefined && sizeOf(payload) > limit) return ['payload: too large'];
  check(schema, payload, 'payload', issues);
  return issues.slice(0, 10);
}

class InvalidPayload extends AppError {
  constructor(channel, issues) {
    super('E_INVALID_PAYLOAD', { message: `The request to ${channel} was not valid.` });
    this.name = 'InvalidPayload';
    this.channel = channel;
    this.issues = issues;
  }
}

/** Wraps a handler: validates its first payload argument, rejects extra arguments, then calls it. */
function guard(channel, schema, fn) {
  return (event, ...args) => {
    if (args.length > 1) throw new InvalidPayload(channel, ['payload: only one value expected']);
    const issues = validatePayload(schema, args[0]);
    if (issues.length) throw new InvalidPayload(channel, issues);
    return fn(event, ...args);
  };
}

/**
 * Makes `ipcMain.handle(channel, fn)` validate every payload. A channel without a schema fails at registration,
 * so a new channel cannot be added without one.
 */
function installValidation(ipcMain, schemas) {
  const original = ipcMain.handle.bind(ipcMain);
  const registered = [];
  ipcMain.handle = (channel, fn) => {
    const schema = schemas[channel];
    if (!schema) throw new Error(`IPC channel "${channel}" has no schema (lib/ipc/schemas).`);
    registered.push(channel);
    return original(channel, guard(channel, schema, fn));
  };
  return { registered, restore: () => { ipcMain.handle = original; } };
}

module.exports = { s, validatePayload, guard, installValidation, InvalidPayload, MAX_JSON_BYTES };
