// Binding expressions for chat plans (step S35, doc 07 section 7). A small, closed grammar; nothing here evaluates code.
//
//   {{steps.<id>.response.status}}
//   {{steps.<id>.response.headers.<name>}}
//   {{steps.<id>.response.body<path>}}        <path> is .name and [n] / [first] / [last] segments, e.g. body.content[0].id or body[first].id
//   {{inputs.<name>}}
//
// An expression is the whole string. A value that contains "{{" is data and is never evaluated again. An array needs an explicit selector
// ([0], [first], [last]); [*] and forEach are not supported here. Keys like __proto__ and names that look sensitive (token, password, ...) are
// refused, only the object's own properties are read, and the result must be a string, number or boolean of limited length.
// Failures are ExpressionError with a code and a message that shows the path, so the user can pick another path or enter a value.

const { sensitiveName } = require('../aiRedaction');
const { looksLikeSecret } = require('../redaction');

const MAX_EXPRESSION = 300;
const MAX_DEPTH = 20;
const DEFAULT_MAX_VALUE = 2000;
const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
const STEP_ID = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const NAME = /^[A-Za-z_][A-Za-z0-9_-]{0,63}$/;
const HEADER = /^[A-Za-z0-9-]{1,64}$/;

class ExpressionError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'ExpressionError';
    this.code = code;
    Object.assign(this, details);
  }
}

function parsePath(text, expression) {
  const segments = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === '.') {
      const match = /^\.([A-Za-z_][A-Za-z0-9_-]{0,63})/.exec(text.slice(i));
      if (!match) throw new ExpressionError('E_EXPR_SYNTAX', `The path in ${expression} has a name that is not allowed at position ${i}.`);
      if (FORBIDDEN.has(match[1])) throw new ExpressionError('E_EXPR_FORBIDDEN', `The name "${match[1]}" cannot be used in ${expression}.`);
      segments.push({ key: match[1] });
      i += match[0].length;
    } else if (text[i] === '[') {
      const match = /^\[(\d{1,6}|first|last)\]/.exec(text.slice(i));
      if (!match) throw new ExpressionError('E_EXPR_SYNTAX', `${expression} has an array selector that is not supported. Use [0], [first] or [last].`);
      segments.push(/^\d+$/.test(match[1]) ? { index: Number(match[1]) } : { selector: match[1] });
      i += match[0].length;
    } else throw new ExpressionError('E_EXPR_SYNTAX', `${expression} has an unexpected character at position ${i} of its path.`);
    if (segments.length > MAX_DEPTH) throw new ExpressionError('E_EXPR_SYNTAX', `${expression} goes deeper than ${MAX_DEPTH} levels.`);
  }
  return segments;
}

/** Parses an expression into a reference, or throws ExpressionError. */
function parse(expression) {
  if (typeof expression !== 'string' || expression.length === 0) throw new ExpressionError('E_EXPR_SYNTAX', 'The expression is empty.');
  if (expression.length > MAX_EXPRESSION) throw new ExpressionError('E_EXPR_SYNTAX', `An expression can be at most ${MAX_EXPRESSION} characters.`);
  const inner = /^\{\{([^{}]+)\}\}$/.exec(expression);
  if (!inner) throw new ExpressionError('E_EXPR_SYNTAX', `${shorten(expression)} is not a single {{...}} expression.`);
  const body = inner[1].trim();
  let m = /^inputs\.([A-Za-z_][A-Za-z0-9_-]{0,63})$/.exec(body);
  if (m) {
    if (FORBIDDEN.has(m[1])) throw new ExpressionError('E_EXPR_FORBIDDEN', `The name "${m[1]}" cannot be used in ${expression}.`);
    return { kind: 'input', name: m[1] };
  }
  m = /^steps\.([A-Za-z][A-Za-z0-9_]{0,31})\.response\.(status|headers\.([A-Za-z0-9-]{1,64})|body)(.*)$/.exec(body);
  if (!m || !STEP_ID.test(m[1])) throw new ExpressionError('E_EXPR_SYNTAX', `${shorten(expression)} must look like {{steps.s1.response.body.field}}, {{steps.s1.response.status}} or {{inputs.name}}.`);
  const [, stepId, part, header, rest] = m;
  if (part === 'status' || header) {
    if (rest !== '') throw new ExpressionError('E_EXPR_SYNTAX', `${shorten(expression)} cannot have a path after ${part === 'status' ? 'status' : 'a header name'}.`);
    return part === 'status' ? { kind: 'step', stepId, part: 'status', path: [] } : { kind: 'step', stepId, part: 'header', header: header.toLowerCase(), path: [] };
  }
  return { kind: 'step', stepId, part: 'body', path: parsePath(rest, expression) };
}

const shorten = (text) => (String(text).length > 80 ? `${String(text).slice(0, 77)}...` : String(text));

/** The canonical text of a reference, as stored in plans. */
function format(ref) {
  if (ref.kind === 'input') return `{{inputs.${ref.name}}}`;
  if (ref.part === 'status') return `{{steps.${ref.stepId}.response.status}}`;
  if (ref.part === 'header') return `{{steps.${ref.stepId}.response.headers.${ref.header}}}`;
  return `{{steps.${ref.stepId}.response.body${pathText(ref.path)}}}`;
}

function pathText(path) {
  return path.map((s) => (s.key !== undefined ? `.${s.key}` : s.index !== undefined ? `[${s.index}]` : `[${s.selector}]`)).join('');
}

const own = (object, key) => object !== null && typeof object === 'object' && Object.prototype.hasOwnProperty.call(object, key);

function walk(root, path, expression) {
  let value = root;
  let shown = '';
  for (const segment of path) {
    if (segment.key !== undefined) {
      shown += `.${segment.key}`;
      if (Array.isArray(value)) throw new ExpressionError('E_EXPR_ARRAY_SELECTOR', `${shown.slice(0, shown.length - segment.key.length - 1) || 'The body'} is a list, so ${expression} needs [0], [first] or [last] before .${segment.key}.`, { path: shown });
      if (sensitiveName(segment.key)) throw new ExpressionError('E_EXPR_SENSITIVE', `${segment.key} looks like a secret, so it cannot be bound${shown ? ` (at ${shown})` : ''}.`, { path: shown });
      if (!own(value, segment.key)) throw new ExpressionError('E_EXPR_PATH_MISSING', `The response has nothing at ${shown}.`, { path: shown });
      value = value[segment.key];
    } else {
      shown += segment.index !== undefined ? `[${segment.index}]` : `[${segment.selector}]`;
      if (!Array.isArray(value)) throw new ExpressionError('E_EXPR_TYPE', `${shown} was used on something that is not a list (at ${shown}).`, { path: shown });
      const index = segment.index !== undefined ? segment.index : segment.selector === 'first' ? 0 : value.length - 1;
      if (value.length === 0 || index < 0 || index >= value.length) throw new ExpressionError('E_EXPR_PATH_MISSING', `The list is ${value.length === 0 ? 'empty' : `too short for ${shown}`}.`, { path: shown });
      value = value[index];
    }
  }
  return value;
}

/**
 * Evaluates an expression against { steps: { s1: { response: { status, headers, body } } }, inputs: {} } and returns the value.
 * Throws ExpressionError (with .code) when the path is missing, the value is the wrong kind or too long, or it looks like a secret.
 */
function evaluate(expression, context = {}, { maxValueLength = DEFAULT_MAX_VALUE } = {}) {
  const ref = typeof expression === 'string' ? parse(expression)
    : expression && typeof expression === 'object' && (expression.kind === 'input' || expression.kind === 'step') ? expression : parse(null);
  let raw;
  if (ref.kind === 'input') {
    const inputs = context.inputs;
    if (!own(inputs, ref.name)) throw new ExpressionError('E_EXPR_PATH_MISSING', `There is no input called ${ref.name}.`, { path: ref.name });
    raw = inputs[ref.name];
  } else {
    const step = own(context.steps, ref.stepId) ? context.steps[ref.stepId] : null;
    const response = step && step.response;
    if (!response) throw new ExpressionError('E_EXPR_PATH_MISSING', `Step ${ref.stepId} has no response yet.`, { path: ref.stepId });
    if (ref.part === 'status') raw = response.status;
    else if (ref.part === 'header') {
      const headers = response.headers && typeof response.headers === 'object' ? response.headers : {};
      const key = Object.keys(headers).find((k) => k.toLowerCase() === ref.header);
      if (key === undefined) throw new ExpressionError('E_EXPR_PATH_MISSING', `The response has no ${ref.header} header.`, { path: ref.header });
      raw = Array.isArray(headers[key]) ? headers[key][0] : headers[key];
    } else {
      let body = response.body;
      if (typeof body === 'string') { try { body = JSON.parse(body); } catch { throw new ExpressionError('E_EXPR_TYPE', `The response from ${ref.stepId} is not JSON, so there is no path to read.`, { path: '' }); } }
      raw = walk(body, ref.path, format(ref));
    }
  }
  return checkValue(raw, { maxValueLength }, format(ref));
}

/** A bound value must be a string, number or boolean of limited length, and must not look like a secret. */
function checkValue(value, { maxValueLength = DEFAULT_MAX_VALUE } = {}, where = 'the value') {
  if (value === null || value === undefined) throw new ExpressionError('E_EXPR_TYPE', `${where} is empty (null).`);
  if (typeof value === 'object') throw new ExpressionError('E_EXPR_TYPE', `${where} is ${Array.isArray(value) ? 'a list' : 'an object'}, not a single value. Choose a field inside it.`);
  if (typeof value === 'number' && !Number.isFinite(value)) throw new ExpressionError('E_EXPR_TYPE', `${where} is not a usable number.`);
  if (!['string', 'number', 'boolean'].includes(typeof value)) throw new ExpressionError('E_EXPR_TYPE', `${where} is not text, a number or true/false.`);
  if (typeof value === 'string') {
    if (value.length > maxValueLength) throw new ExpressionError('E_EXPR_TOO_LONG', `${where} is ${value.length} characters; at most ${maxValueLength} are allowed.`);
    if (looksLikeSecret(value)) throw new ExpressionError('E_EXPR_SENSITIVE', `${where} looks like a secret, so it is not passed on.`);
  }
  return value;
}

module.exports = { MAX_EXPRESSION, DEFAULT_MAX_VALUE, ExpressionError, parse, format, evaluate, checkValue };
