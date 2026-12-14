// Cost guards for GraphQL documents (step S30). Pure ES module shared by the UI, the main process and tests.
//
//   measureDocument(query) -> { depth, fields, aliases, operations, readable }
//   evaluateGuards(measure, thresholds?) -> [{ id, message, value, limit }]
//
// Depth is the deepest selection-set nesting ({ a { b } } is 2). Fields counts every field the server would resolve, with fragment
// spreads expanded (a cycle is cut). Aliases counts `alias: field`. A document that cannot be read gives readable: false and no warnings;
// the server will report the syntax error.

export const DEFAULT_THRESHOLDS = Object.freeze({ depth: 8, fields: 200, aliases: 20 });

function tokenize(source) {
  const tokens = [];
  let i = 0;
  const text = String(source || '');
  while (i < text.length) {
    const c = text[i];
    if (c === '#') { while (i < text.length && text[i] !== '\n' && text[i] !== '\r') i += 1; continue; }
    if (text.startsWith('"""', i)) { const end = text.indexOf('"""', i + 3); i = end === -1 ? text.length : end + 3; tokens.push({ t: 'str' }); continue; }
    if (c === '"') { i += 1; while (i < text.length && text[i] !== '"' && text[i] !== '\n') i += text[i] === '\\' ? 2 : 1; i += 1; tokens.push({ t: 'str' }); continue; }
    if (/[A-Za-z_]/.test(c)) { let j = i + 1; while (j < text.length && /[A-Za-z0-9_]/.test(text[j])) j += 1; tokens.push({ t: 'name', v: text.slice(i, j) }); i = j; continue; }
    if (/[-0-9]/.test(c)) { let j = i + 1; while (j < text.length && /[0-9.eE+-]/.test(text[j])) j += 1; tokens.push({ t: 'num' }); i = j; continue; }
    if (text.startsWith('...', i)) { tokens.push({ t: 'p', v: '...' }); i += 3; continue; }
    if (/[\s,﻿]/.test(c)) { i += 1; continue; }
    tokens.push({ t: 'p', v: c });
    i += 1;
  }
  return tokens;
}

class Reader {
  constructor(tokens) { this.tokens = tokens; this.i = 0; }
  peek() { return this.tokens[this.i]; }
  isP(v) { const t = this.tokens[this.i]; return !!t && t.t === 'p' && t.v === v; }
  isName(v) { const t = this.tokens[this.i]; return !!t && t.t === 'name' && (v === undefined || t.v === v); }
  next() { const t = this.tokens[this.i]; this.i += 1; return t; }
  done() { return this.i >= this.tokens.length; }
}

/** Skips a balanced ( ... ) or [ ... ] or { ... } group starting at the current token. Returns false when it never closes. */
function skipGroup(r) {
  const open = r.next();
  const close = { '(': ')', '[': ']', '{': '}' }[open.v];
  let depth = 1;
  while (!r.done() && depth > 0) {
    const t = r.next();
    if (t.t === 'p') { if (t.v === open.v) depth += 1; else if (t.v === close) depth -= 1; }
  }
  return depth === 0;
}

function skipDirectives(r) {
  while (r.isP('@')) { r.next(); if (r.isName()) r.next(); if (r.isP('(') && !skipGroup(r)) return false; }
  return true;
}

// A selection is a list of { kind: 'field', alias: bool, children } | { kind: 'spread', name } | { kind: 'inline', children }.
function parseSelectionSet(r) {
  if (!r.isP('{')) return null;
  r.next();
  const items = [];
  while (!r.done() && !r.isP('}')) {
    if (r.isP('...')) {
      r.next();
      if (r.isName() && r.peek().v !== 'on') { items.push({ kind: 'spread', name: r.next().v }); if (!skipDirectives(r)) return null; continue; }
      if (r.isName('on')) { r.next(); if (r.isName()) r.next(); }
      if (!skipDirectives(r)) return null;
      const children = parseSelectionSet(r);
      if (!children) return null;
      items.push({ kind: 'inline', children });
      continue;
    }
    if (!r.isName()) return null;
    r.next();
    let alias = false;
    if (r.isP(':')) { r.next(); if (!r.isName()) return null; r.next(); alias = true; }
    if (r.isP('(') && !skipGroup(r)) return null;
    if (!skipDirectives(r)) return null;
    let children = null;
    if (r.isP('{')) { children = parseSelectionSet(r); if (!children) return null; }
    items.push({ kind: 'field', alias, children });
  }
  if (!r.isP('}')) return null;
  r.next();
  return items;
}

function parseDocument(source) {
  const r = new Reader(tokenize(source));
  const operations = [];
  const fragments = new Map();
  while (!r.done()) {
    if (r.isP('{')) { const set = parseSelectionSet(r); if (!set) return null; operations.push(set); continue; }
    if (r.isName('fragment')) {
      r.next();
      if (!r.isName()) return null;
      const name = r.next().v;
      if (r.isName('on')) { r.next(); if (r.isName()) r.next(); }
      if (!skipDirectives(r)) return null;
      const set = parseSelectionSet(r);
      if (!set) return null;
      fragments.set(name, set);
      continue;
    }
    if (r.isName('query') || r.isName('mutation') || r.isName('subscription')) {
      r.next();
      if (r.isName()) r.next();
      if (r.isP('(') && !skipGroup(r)) return null;
      if (!skipDirectives(r)) return null;
      const set = parseSelectionSet(r);
      if (!set) return null;
      operations.push(set);
      continue;
    }
    return null;
  }
  return { operations, fragments };
}

export function measureDocument(query) {
  const parsed = parseDocument(query);
  if (!parsed || parsed.operations.length === 0) return { depth: 0, fields: 0, aliases: 0, operations: 0, readable: false };
  const { operations, fragments } = parsed;
  let fields = 0;
  let aliases = 0;
  const walk = (set, depth, seen) => {
    let deepest = depth;
    for (const item of set) {
      if (item.kind === 'field') {
        fields += 1;
        if (item.alias) aliases += 1;
        if (item.children) deepest = Math.max(deepest, walk(item.children, depth + 1, seen));
      } else if (item.kind === 'inline') {
        deepest = Math.max(deepest, walk(item.children, depth, seen));
      } else if (item.kind === 'spread' && fragments.has(item.name) && !seen.has(item.name)) {
        deepest = Math.max(deepest, walk(fragments.get(item.name), depth, new Set([...seen, item.name])));
      }
    }
    return deepest;
  };
  let depth = 0;
  for (const operation of operations) depth = Math.max(depth, walk(operation, 1, new Set()));
  return { depth, fields, aliases, operations: operations.length, readable: true };
}

/** Accepts only positive whole numbers; anything else falls back to the default. */
export function normalizeThresholds(input) {
  const out = { ...DEFAULT_THRESHOLDS };
  for (const key of Object.keys(DEFAULT_THRESHOLDS)) {
    const value = input && Number(input[key]);
    if (Number.isInteger(value) && value > 0 && value <= 100000) out[key] = value;
  }
  return out;
}

export function evaluateGuards(measure, thresholds) {
  if (!measure || measure.readable !== true) return [];
  const limit = normalizeThresholds(thresholds);
  const warnings = [];
  if (measure.depth > limit.depth) warnings.push({ id: 'depth', value: measure.depth, limit: limit.depth, message: `The selection is ${measure.depth} levels deep (warning above ${limit.depth}). Deep queries can be slow for the service.` });
  if (measure.fields > limit.fields) warnings.push({ id: 'fields', value: measure.fields, limit: limit.fields, message: `The query asks for ${measure.fields} fields (warning above ${limit.fields}). Large selections can be slow for the service.` });
  if (measure.aliases > limit.aliases) warnings.push({ id: 'aliases', value: measure.aliases, limit: limit.aliases, message: `The query uses ${measure.aliases} aliases (warning above ${limit.aliases}). Many aliases repeat the same work many times.` });
  return warnings;
}
