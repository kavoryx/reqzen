'use strict';
// A tiny GraphQL executor for the sample schema only (step S41). It understands queries and mutations with fields, aliases, arguments,
// variables, lists and objects. It does not support fragments, directives, subscriptions or introspection, and says so plainly.

class GqlError extends Error {}

function tokenize(text) {
  const tokens = []; let i = 0; const n = text.length;
  while (i < n) {
    const c = text[i];
    if (/[\s,﻿]/.test(c)) { i += 1; continue; }
    if (c === '#') { while (i < n && text[i] !== '\n') i += 1; continue; }
    if (c === '"') {
      if (text.startsWith('"""', i)) throw new GqlError('Block strings are not supported by the sample server.');
      let out = ''; i += 1;
      while (i < n && text[i] !== '"') {
        if (text[i] === '\\') { const next = text[i + 1]; const map = { n: '\n', t: '\t', r: '\r', '"': '"', '\\': '\\', '/': '/' }; if (next in map) out += map[next]; else throw new GqlError('This string escape is not supported by the sample server.'); i += 2; } else { out += text[i]; i += 1; }
      }
      if (text[i] !== '"') throw new GqlError('Unterminated string.');
      i += 1; tokens.push({ t: 'string', v: out }); continue;
    }
    if (text.startsWith('...', i)) throw new GqlError('Fragments are not supported by the sample server.');
    if (c === '@') throw new GqlError('Directives are not supported by the sample server.');
    if ('{}()[]:=!$'.includes(c)) { tokens.push({ t: c }); i += 1; continue; }
    const num = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i, i + 40));
    if (num) { tokens.push({ t: 'number', v: Number(num[0]), int: !/[.eE]/.test(num[0]) }); i += num[0].length; continue; }
    const name = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i, i + 200));
    if (name) { tokens.push({ t: 'name', v: name[0] }); i += name[0].length; continue; }
    throw new GqlError(`Syntax error: unexpected character "${c}".`);
  }
  tokens.push({ t: 'eof' });
  return tokens;
}

function parse(text) {
  const tokens = tokenize(text); let p = 0;
  const peek = () => tokens[p];
  const next = () => tokens[p++];
  const expect = (t) => { const tok = next(); if (tok.t !== t) throw new GqlError(`Syntax error: expected "${t}".`); return tok; };
  const name = () => { const tok = next(); if (tok.t !== 'name') throw new GqlError('Syntax error: expected a name.'); return tok.v; };

  function value() {
    const tok = next();
    if (tok.t === '$') return { kind: 'var', name: name() };
    if (tok.t === 'number' || tok.t === 'string') return { kind: 'lit', value: tok.v, int: tok.int };
    if (tok.t === 'name') { if (tok.v === 'true') return { kind: 'lit', value: true }; if (tok.v === 'false') return { kind: 'lit', value: false }; if (tok.v === 'null') return { kind: 'lit', value: null }; return { kind: 'lit', value: tok.v, enum: true }; }
    if (tok.t === '[') { const items = []; while (peek().t !== ']') { if (peek().t === 'eof') throw new GqlError('Syntax error: unterminated list.'); items.push(value()); } next(); return { kind: 'list', items }; }
    if (tok.t === '{') { const fields = {}; while (peek().t !== '}') { if (peek().t === 'eof') throw new GqlError('Syntax error: unterminated object.'); const key = name(); expect(':'); fields[key] = value(); } next(); return { kind: 'object', fields }; }
    throw new GqlError('Syntax error: unexpected token in a value.');
  }
  function typeRef() {
    let depth = 0; let base = '';
    while (peek().t === '[') { next(); depth += 1; }
    base = name();
    while (peek().t === '!' || peek().t === ']') next();
    return { base, list: depth > 0 };
  }
  function selection() {
    expect('{'); const fields = [];
    while (peek().t !== '}') {
      if (peek().t === 'eof') throw new GqlError('Syntax error: unterminated selection.');
      let alias = null; let fieldName = name();
      if (peek().t === ':') { next(); alias = fieldName; fieldName = name(); }
      const args = {};
      if (peek().t === '(') { next(); while (peek().t !== ')') { if (peek().t === 'eof') throw new GqlError('Syntax error: unterminated arguments.'); const key = name(); expect(':'); args[key] = value(); } next(); }
      const sub = peek().t === '{' ? selection() : null;
      fields.push({ name: fieldName, alias: alias || fieldName, args, selection: sub });
    }
    next(); return fields;
  }
  let operation = 'query'; let opName = null; const variables = {};
  if (peek().t === 'name') {
    const word = peek().v;
    if (word === 'query' || word === 'mutation') { next(); operation = word; if (peek().t === 'name') opName = name(); }
    else if (word === 'subscription') throw new GqlError('Subscriptions are not supported by the sample server.');
    else throw new GqlError(`Syntax error: unexpected "${word}".`);
    if (peek().t === '(') {
      next();
      while (peek().t !== ')') {
        if (peek().t === 'eof') throw new GqlError('Syntax error: unterminated variable definitions.');
        expect('$'); const vname = name(); expect(':'); const type = typeRef();
        let def; if (peek().t === '=') { next(); def = value(); }
        variables[vname] = { type, default: def };
      }
      next();
    }
  }
  const sel = selection();
  if (peek().t !== 'eof') throw new GqlError('Only one operation per document is supported by the sample server.');
  return { operation, name: opName, variables, selection: sel };
}

// --- schema (mirrors lib/sample/project/shop-service/src/main/resources/schema/schema.graphqls) -------------------------------
const FIELDS = {
  Item: ['id', 'name', 'category', 'price', '__typename'],
  ItemPage: ['items', 'page', 'total', '__typename'],
  Order: ['id', 'item', 'status', 'quantity', '__typename'],
  OrderPage: ['orders', 'page', 'total', '__typename'],
};
const STATUS = ['OPEN', 'CANCELLED', 'SHIPPED'];
const ROOT = {
  query: {
    items: { returns: 'ItemPage', args: { category: 'String', page: 'Int', size: 'Int' } },
    item: { returns: 'Item', args: { id: 'ID!' } },
    orders: { returns: 'OrderPage', args: { status: 'Enum', page: 'Int', size: 'Int' } },
    order: { returns: 'Order', args: { id: 'ID!' } },
  },
  mutation: {
    createOrder: { returns: 'Order', args: { input: 'Input!' } },
    cancelOrder: { returns: 'Order', args: { id: 'ID!' } },
  },
};

function coerce(node, vars, path) {
  if (node.kind === 'var') { if (!(node.name in vars)) return undefined; return vars[node.name]; }
  if (node.kind === 'lit') return node.value;
  if (node.kind === 'list') return node.items.map((n) => coerce(n, vars, path));
  const out = {}; for (const [k, v] of Object.entries(node.fields)) out[k] = coerce(v, vars, path); return out;
}

function execute(documentText, rawVariables, store) {
  let doc;
  try { doc = parse(String(documentText || '')); } catch (error) { return { errors: [{ message: error instanceof GqlError ? error.message : 'The query could not be read.' }] }; }
  const variables = {};
  for (const [vname, def] of Object.entries(doc.variables)) {
    let v = rawVariables && Object.prototype.hasOwnProperty.call(rawVariables, vname) ? rawVariables[vname] : undefined;
    if (v === undefined && def.default) v = coerce(def.default, {}, []);
    variables[vname] = v;
  }
  const errors = []; const data = {};
  const roots = ROOT[doc.operation];
  const problem = (message, path) => errors.push({ message, path });

  const argValue = (field, key, spec, path) => {
    const node = field.args[key];
    const value = node ? coerce(node, variables, path) : undefined;
    if (value === undefined || value === null) {
      if (spec.endsWith('!')) { problem(`Argument "${key}" of type "${spec}" is required, but it was not provided.`, path); return { missing: true }; }
      return { value: undefined };
    }
    if (spec.startsWith('Int') && !(Number.isInteger(value))) { problem(`Argument "${key}" must be a whole number.`, path); return { missing: true }; }
    if (spec === 'Enum' && !STATUS.includes(value)) { problem(`Argument "${key}" must be one of ${STATUS.join(', ')}.`, path); return { missing: true }; }
    if (spec.startsWith('String') && typeof value !== 'string') { problem(`Argument "${key}" must be a string.`, path); return { missing: true }; }
    if (spec.startsWith('ID') && typeof value !== 'string' && !Number.isInteger(value)) { problem(`Argument "${key}" must be an ID.`, path); return { missing: true }; }
    return { value };
  };

  const project = (type, source, selection, path) => {
    if (source === null || source === undefined) return null;
    const out = {};
    for (const field of selection || []) {
      const here = [...path, field.alias];
      if (field.name === '__typename') { out[field.alias] = type; continue; }
      if (!FIELDS[type].includes(field.name)) { problem(`Cannot query field "${field.name}" on type "${type}".`, here); continue; }
      let child = source[field.name];
      if (type === 'Order' && field.name === 'item') child = store.items.find((i) => i.id === source.itemId) || null;
      if (type === 'ItemPage' && field.name === 'items') { out[field.alias] = (source.items || []).map((i) => project('Item', i, field.selection, here)); continue; }
      if (type === 'OrderPage' && field.name === 'orders') { out[field.alias] = (source.orders || []).map((o) => project('Order', o, field.selection, here)); continue; }
      if (type === 'Order' && field.name === 'item') { out[field.alias] = project('Item', child, field.selection, here); continue; }
      if (field.selection) { problem(`Field "${field.name}" must not have a selection since type "${typeof child}" has no subfields.`, here); continue; }
      out[field.alias] = child === undefined ? null : child;
    }
    return out;
  };

  for (const field of doc.selection) {
    const path = [field.alias];
    if (field.name === '__typename') { data[field.alias] = doc.operation === 'query' ? 'Query' : 'Mutation'; continue; }
    if (field.name.startsWith('__')) { problem('Introspection is not available in the sample server.', path); continue; }
    const spec = roots[field.name];
    if (!spec) { problem(`Cannot query field "${field.name}" on type "${doc.operation === 'query' ? 'Query' : 'Mutation'}".`, path); continue; }
    const args = {}; let bad = false;
    for (const key of Object.keys(field.args)) if (!(key in spec.args)) { problem(`Unknown argument "${key}" on field "${field.name}".`, path); bad = true; }
    for (const [key, type] of Object.entries(spec.args)) { const r = argValue(field, key, type, path); if (r.missing) bad = true; else args[key] = r.value; }
    if (bad) { data[field.alias] = null; continue; }
    if (!field.selection) { problem(`Field "${field.name}" of type "${spec.returns}" must have a selection of subfields.`, path); data[field.alias] = null; continue; }
    let source = null;
    if (field.name === 'items') source = store.listItems({ category: args.category, page: args.page, size: args.size });
    else if (field.name === 'item') source = store.items.find((i) => i.id === String(args.id)) || null;
    else if (field.name === 'orders') source = store.listOrders({ status: args.status, page: args.page, size: args.size });
    else if (field.name === 'order') source = store.orders.find((o) => o.id === String(args.id)) || null;
    else if (field.name === 'createOrder') {
      const input = args.input || {};
      if (!input || typeof input.itemId !== 'string' && !Number.isInteger(input.itemId)) { problem('Argument "input.itemId" is required.', path); data[field.alias] = null; continue; }
      const made = store.createOrder({ itemId: String(input.itemId), quantity: input.quantity === undefined ? 1 : input.quantity });
      if (made.error) { problem(made.error, path); data[field.alias] = null; continue; }
      source = made.order;
    } else if (field.name === 'cancelOrder') {
      const done = store.cancelOrder(String(args.id));
      if (done.error) { problem(done.error, path); data[field.alias] = null; continue; }
      source = done.order;
    }
    data[field.alias] = project(spec.returns, source, field.selection, path);
  }
  return errors.length ? { data, errors } : { data };
}

module.exports = { execute, parse, GqlError, FIELDS, ROOT };
