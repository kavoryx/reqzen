// Tolerant GraphQL SDL parser (step S22). No dependency, never throws: problems become diagnostics and the parser
// recovers at the next top-level keyword so one broken definition does not hide the rest of the schema.
//
//   parseSdl(text, { file }) -> { types: Map, extensions: [], diagnostics: [{file, line, message}] }
//   mergeSdl([parsed, ...])  -> { types: Map, diagnostics }   (extensions are folded into their base types)

const KEYWORDS = new Set(['type', 'interface', 'union', 'enum', 'input', 'scalar', 'directive', 'extend', 'schema']);
const MAX_TEXT = 4 * 1024 * 1024;

// --- Tokenizer --------------------------------------------------------------------------------------------------

function dedentBlock(raw) {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  let common = Infinity;
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === '') continue;
    common = Math.min(common, line.length - line.replace(/^[ \t]+/, '').length);
  }
  if (Number.isFinite(common) && common > 0) for (let i = 1; i < lines.length; i += 1) lines[i] = lines[i].slice(common);
  while (lines.length && lines[0].trim() === '') lines.shift();
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  return lines.join('\n');
}

function unescapeString(raw) {
  return raw.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (_m, c) => {
    if (c[0] === 'u' && c.length === 5) return String.fromCharCode(parseInt(c.slice(1), 16));
    return { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f' }[c] ?? c;
  });
}

function tokenize(text) {
  const tokens = [];
  const commentLines = new Map(); // line -> text, for lines holding only a # comment
  const trailing = new Map();     // line -> text after tokens on the same line
  const lastTokenLine = () => (tokens.length ? tokens[tokens.length - 1].endLine : 0);
  let i = 0;
  let line = 1;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '\n') { line += 1; i += 1; continue; }
    if (c === ' ' || c === '\t' || c === '\r' || c === ',' || c === '﻿') { i += 1; continue; }
    if (c === '#') {
      let j = i + 1;
      while (j < n && text[j] !== '\n') j += 1;
      const body = text.slice(i + 1, j).replace(/\r$/, '').trim();
      if (lastTokenLine() === line) trailing.set(line, body); else commentLines.set(line, body);
      i = j;
      continue;
    }
    const start = line;
    if (text.startsWith('"""', i)) {
      let j = i + 3;
      let raw = '';
      let closed = false;
      while (j < n) {
        if (text.startsWith('\\"""', j)) { raw += '"""'; j += 4; continue; }
        if (text.startsWith('"""', j)) { closed = true; j += 3; break; }
        if (text[j] === '\n') line += 1;
        raw += text[j];
        j += 1;
      }
      tokens.push({ type: 'block', value: dedentBlock(raw), line: start, endLine: line, unterminated: !closed });
      i = j;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      let raw = '';
      let closed = false;
      while (j < n && text[j] !== '\n') {
        if (text[j] === '\\' && j + 1 < n) { raw += text[j] + text[j + 1]; j += 2; continue; }
        if (text[j] === '"') { closed = true; j += 1; break; }
        raw += text[j];
        j += 1;
      }
      tokens.push({ type: 'string', value: unescapeString(raw), raw: text.slice(i, j), line: start, endLine: start, unterminated: !closed });
      i = j;
      continue;
    }
    if (text.startsWith('...', i)) { tokens.push({ type: 'punct', value: '...', line, endLine: line }); i += 3; continue; }
    if ('!$&():=@[]{|}'.includes(c)) { tokens.push({ type: 'punct', value: c, line, endLine: line }); i += 1; continue; }
    let m = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/.exec(text.slice(i, i + 64));
    if (m && m[0] !== '-') { tokens.push({ type: 'number', value: m[0], line, endLine: line }); i += m[0].length; continue; }
    m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(text.slice(i, i + 128));
    if (m) { tokens.push({ type: 'name', value: m[0], line, endLine: line }); i += m[0].length; continue; }
    tokens.push({ type: 'invalid', value: c, line, endLine: line });
    i += 1;
  }
  return { tokens, commentLines, trailing };
}

// --- Parser -----------------------------------------------------------------------------------------------------

class Recover extends Error {}

function parseSdl(input, { file = '' } = {}) {
  const diagnostics = [];
  const types = new Map();
  const extensions = [];
  const result = { types, extensions, diagnostics };
  let text = typeof input === 'string' ? input : '';
  if (text.length > MAX_TEXT) { diagnostics.push({ file, line: 1, message: 'The schema file is too large and was cut short.' }); text = text.slice(0, MAX_TEXT); }
  const { tokens, commentLines, trailing } = tokenize(text);
  let p = 0;
  const diag = (line, message) => { if (diagnostics.length < 200) diagnostics.push({ file, line, message }); };
  const peek = (k = 0) => tokens[p + k];
  const lineOf = () => (peek() ? peek().line : (tokens.length ? tokens[tokens.length - 1].line : 1));
  const isPunct = (v, k = 0) => { const t = peek(k); return Boolean(t && t.type === 'punct' && t.value === v); };
  const isName = (v, k = 0) => { const t = peek(k); return Boolean(t && t.type === 'name' && (v === undefined || t.value === v)); };
  const fail = (message) => { diag(lineOf(), message); throw new Recover(message); };
  const expectPunct = (v) => { if (!isPunct(v)) fail(`Expected "${v}"${peek() ? ` but found "${peek().value}"` : ' at the end of the file'}.`); return tokens[p++]; };
  const expectName = (what) => { if (!isName()) fail(`Expected ${what}${peek() ? ` but found "${peek().value}"` : ' at the end of the file'}.`); return tokens[p++].value; };
  const atLineStart = (k = 0) => { const t = peek(k); const prev = tokens[p + k - 1]; return Boolean(t && (!prev || prev.endLine < t.line)); };

  // Hash comments directly above a line (no blank line between) and one trailing on the same line.
  const commentFor = (line, endLine) => {
    const parts = [];
    for (let l = line - 1; commentLines.has(l); l -= 1) parts.unshift(commentLines.get(l));
    const tail = trailing.get(endLine ?? line);
    if (tail) parts.push(tail);
    return parts.join('\n');
  };
  const takeDescription = () => {
    const t = peek();
    if (t && (t.type === 'string' || t.type === 'block')) {
      p += 1;
      if (t.unterminated) diag(t.line, 'A string is not closed.');
      return { text: t.value, source: t.type === 'block' ? 'blockString' : 'string' };
    }
    return null;
  };
  const finishDoc = (node, description, line, endLine) => {
    const comment = commentFor(line, endLine);
    node.comment = comment;
    if (description) { node.description = description.text; node.descriptionSource = description.source; }
    else if (comment) { node.description = comment; node.descriptionSource = 'hashComment'; }
    else { node.description = ''; node.descriptionSource = ''; }
    return node;
  };

  function parseValue() {
    const t = peek();
    if (!t) fail('Expected a value at the end of the file.');
    if (t.type === 'punct' && t.value === '[') {
      const start = p; p += 1;
      while (peek() && !isPunct(']')) parseValue();
      expectPunct(']');
      return tokens.slice(start, p).map((x) => x.raw ?? x.value).join(' ').replace(/\[ /, '[').replace(/ \]/, ']');
    }
    if (t.type === 'punct' && t.value === '{') {
      const start = p; p += 1;
      while (peek() && !isPunct('}')) { expectName('a field name'); expectPunct(':'); parseValue(); }
      expectPunct('}');
      return tokens.slice(start, p).map((x) => x.raw ?? x.value).join(' ');
    }
    if (t.type === 'punct' && t.value === '$') { p += 1; return `$${expectName('a variable name')}`; }
    if (t.type === 'string') { p += 1; return t.raw; }
    if (t.type === 'block') { p += 1; return JSON.stringify(t.value); }
    if (t.type === 'number' || t.type === 'name') { p += 1; return t.value; }
    return fail(`Unexpected "${t.value}" in a value.`);
  }

  function parseDirectives() {
    const out = [];
    while (isPunct('@')) {
      p += 1;
      const name = expectName('a directive name');
      const args = {};
      if (isPunct('(')) {
        p += 1;
        while (peek() && !isPunct(')')) { const key = expectName('an argument name'); expectPunct(':'); args[key] = parseValue(); }
        expectPunct(')');
      }
      out.push({ name, args });
    }
    return out;
  }

  function parseTypeRef() {
    let list = false;
    let itemNonNull = false;
    let name;
    if (isPunct('[')) {
      p += 1; list = true;
      const inner = parseTypeRef();
      name = inner.type; itemNonNull = inner.nonNull;
      if (inner.list) list = true;
      expectPunct(']');
    } else {
      name = expectName('a type name');
    }
    const nonNull = isPunct('!');
    if (nonNull) p += 1;
    const ref = list ? `[${name}${itemNonNull ? '!' : ''}]${nonNull ? '!' : ''}` : `${name}${nonNull ? '!' : ''}`;
    return { type: name, list, nonNull, itemNonNull, typeRef: ref };
  }

  function applyDirectives(node, directives) {
    node.directives = directives;
    const dep = directives.find((d) => d.name === 'deprecated');
    node.deprecated = Boolean(dep);
    node.deprecationReason = dep && typeof dep.args.reason === 'string' ? dep.args.reason.replace(/^"|"$/g, '') : '';
    return node;
  }

  function parseArguments() {
    const args = [];
    if (!isPunct('(')) return args;
    p += 1;
    while (peek() && !isPunct(')')) {
      const description = takeDescription();
      const line = lineOf();
      const name = expectName('an argument name');
      expectPunct(':');
      const ref = parseTypeRef();
      let def;
      if (isPunct('=')) { p += 1; def = parseValue(); }
      const arg = { name, ...ref, default: def, line };
      applyDirectives(arg, parseDirectives());
      finishDoc(arg, description, line, tokens[p - 1] ? tokens[p - 1].endLine : line);
      args.push(arg);
    }
    expectPunct(')');
    return args;
  }

  const looksLikeNextDefinition = () => isName() && KEYWORDS.has(peek().value) && atLineStart() && isName(undefined, 1) && !isPunct(':', 2) && !isPunct('(', 2);

  // Object, interface and input fields: `name(args): Type @directives`.
  function parseFields(isInput) {
    const fields = [];
    if (!isPunct('{')) return fields;
    p += 1;
    while (peek() && !isPunct('}')) {
      if (looksLikeNextDefinition()) { diag(lineOf(), 'Missing "}" before the next definition.'); return fields; }
      const fieldStart = p;
      try {
        const description = takeDescription();
        const line = lineOf();
        const name = expectName('a field name');
        const args = isInput ? [] : parseArguments();
        expectPunct(':');
        const ref = parseTypeRef();
        let def;
        if (isInput && isPunct('=')) { p += 1; def = parseValue(); }
        const field = { name, args, ...ref, default: def, line };
        applyDirectives(field, parseDirectives());
        finishDoc(field, description, line, tokens[p - 1].endLine);
        fields.push(field);
      } catch (error) {
        if (!(error instanceof Recover)) throw error;
        // Skip to the next field: a token that starts a line, or the closing brace.
        if (p === fieldStart || !looksLikeNextDefinition()) p += 1;
        while (peek() && !isPunct('}') && !(atLineStart() && (isName() || peek().type === 'string' || peek().type === 'block')) && !looksLikeNextDefinition()) p += 1;
      }
    }
    if (isPunct('}')) p += 1; else diag(lineOf(), 'Missing "}" at the end of the file.');
    return fields;
  }

  function parseImplements() {
    const out = [];
    if (!isName('implements')) return out;
    p += 1;
    if (isPunct('&')) p += 1;
    out.push(expectName('an interface name'));
    while (isPunct('&')) { p += 1; out.push(expectName('an interface name')); }
    return out;
  }

  function parseDefinition() {
    const description = takeDescription();
    const first = peek();
    if (!first) return;
    const line = first.line;
    let isExtension = false;
    if (isName('extend')) { isExtension = true; p += 1; }
    const keyword = expectName('a definition keyword such as type or enum');
    if (!KEYWORDS.has(keyword) || keyword === 'extend') fail(`Unknown definition "${keyword}".`);
    const node = { kind: keyword === 'type' ? 'object' : keyword, file, line, fields: [], directives: [] };
    if (keyword === 'schema') {
      node.name = 'schema';
      applyDirectives(node, parseDirectives());
      node.operationTypes = {};
      if (isPunct('{')) {
        p += 1;
        while (peek() && !isPunct('}')) { const op = expectName('an operation'); expectPunct(':'); node.operationTypes[op] = expectName('a type name'); }
        expectPunct('}');
      }
      finishDoc(node, description, line, line);
      (isExtension ? extensions : extensions).push({ ...node, extendsSchema: true });
      return;
    }
    if (keyword === 'directive') {
      expectPunct('@');
      node.name = expectName('a directive name');
      node.args = parseArguments();
      node.repeatable = false;
      if (isName('repeatable')) { p += 1; node.repeatable = true; }
      expectName('"on"');
      node.locations = [];
      if (isPunct('|')) p += 1;
      node.locations.push(expectName('a location'));
      while (isPunct('|')) { p += 1; node.locations.push(expectName('a location')); }
      finishDoc(node, description, line, line);
      register(node, false);
      return;
    }
    node.name = expectName('a type name');
    if (keyword === 'object' || keyword === 'type' || keyword === 'interface') node.interfaces = parseImplements();
    applyDirectives(node, parseDirectives());
    if (keyword === 'union') {
      node.members = [];
      if (isPunct('=')) {
        p += 1;
        if (isPunct('|')) p += 1;
        node.members.push(expectName('a member type'));
        while (isPunct('|')) { p += 1; node.members.push(expectName('a member type')); }
      }
    } else if (keyword === 'enum') {
      node.values = [];
      if (isPunct('{')) {
        p += 1;
        while (peek() && !isPunct('}')) {
          if (looksLikeNextDefinition()) { diag(lineOf(), 'Missing "}" before the next definition.'); break; }
          const d = takeDescription();
          const vl = lineOf();
          const value = { name: expectName('an enum value'), line: vl };
          applyDirectives(value, parseDirectives());
          finishDoc(value, d, vl, tokens[p - 1].endLine);
          node.values.push(value);
        }
        if (isPunct('}')) p += 1;
      }
    } else if (keyword === 'object' || keyword === 'type' || keyword === 'interface' || keyword === 'input') {
      node.fields = parseFields(keyword === 'input');
    }
    finishDoc(node, description, line, line);
    node.deprecated = node.deprecated === true;
    if (isExtension) extensions.push(node); else register(node, true);
  }

  function register(node, warnDuplicate) {
    const key = node.kind === 'directive' ? `@${node.name}` : node.name;
    if (types.has(key)) { if (warnDuplicate) diag(node.line, `${node.name} is defined more than once in this file.`); return; }
    types.set(key, node);
  }

  while (p < tokens.length) {
    const before = p;
    try {
      parseDefinition();
    } catch (error) {
      if (!(error instanceof Recover)) throw error;
      // Recover at the next top-level keyword that starts a line and is followed by a name.
      if (p === before) p += 1;
      while (peek() && !(isName() && KEYWORDS.has(peek().value) && atLineStart() && (isName(undefined, 1) || isPunct('@', 1)))) p += 1;
    }
    if (p === before) p += 1;
  }
  return result;
}

// --- Merge ------------------------------------------------------------------------------------------------------

function mergeSdl(parsedList) {
  const types = new Map();
  const diagnostics = [];
  const pending = [];
  for (const parsed of Array.isArray(parsedList) ? parsedList : []) {
    if (!parsed || !parsed.types) continue;
    diagnostics.push(...parsed.diagnostics);
    for (const [key, def] of parsed.types) {
      if (types.has(key)) {
        const first = types.get(key);
        diagnostics.push({ file: def.file, line: def.line, message: `${def.name} is already defined in ${first.file || 'another file'}:${first.line}. Use "extend" to add fields; the first definition is kept.` });
        continue;
      }
      types.set(key, { ...def, fields: def.fields ? def.fields.map((f) => ({ ...f, file: def.file })) : def.fields, extended: false });
    }
    pending.push(...parsed.extensions);
  }
  for (const ext of pending) {
    if (ext.extendsSchema) continue;
    let base = types.get(ext.name);
    if (!base) {
      diagnostics.push({ file: ext.file, line: ext.line, message: `"extend ${ext.kind === 'object' ? 'type' : ext.kind} ${ext.name}" has no base definition; its fields are kept anyway.` });
      base = { ...ext, fields: [], extended: true, extensionOnly: true, interfaces: ext.interfaces || [] };
      if (ext.values) base.values = [];
      if (ext.members) base.members = [];
      types.set(ext.name, base);
    }
    base.extended = true;
    for (const field of ext.fields || []) {
      if ((base.fields || []).some((f) => f.name === field.name)) {
        diagnostics.push({ file: ext.file, line: field.line, message: `${ext.name}.${field.name} is defined twice without being an extension of a different type.` });
        continue;
      }
      base.fields.push({ ...field, file: ext.file, fromExtension: true });
    }
    if (ext.values) for (const v of ext.values) if (!(base.values || []).some((x) => x.name === v.name)) base.values.push(v);
    if (ext.members) for (const m of ext.members) if (!(base.members || []).includes(m)) base.members.push(m);
    if (ext.interfaces) for (const i of ext.interfaces) if (!(base.interfaces || []).includes(i)) (base.interfaces = base.interfaces || []).push(i);
    if (ext.directives) base.directives = [...(base.directives || []), ...ext.directives];
  }
  // Duplicate field names inside one definition.
  for (const def of types.values()) {
    const seen = new Set();
    for (const f of def.fields || []) {
      if (seen.has(f.name)) diagnostics.push({ file: def.file, line: f.line, message: `${def.name}.${f.name} is declared twice.` });
      seen.add(f.name);
    }
  }
  return { types, diagnostics };
}

module.exports = { parseSdl, mergeSdl, tokenize, dedentBlock };
