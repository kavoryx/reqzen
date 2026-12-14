// A parser for .proto files (proto2 and proto3, the parts that decide how a message looks on the wire and which calls a service has).
// Pure text in, a resolved schema out. Nothing is read from disk or the network: imports come from the files the caller supplies,
// plus the Google well-known types. Anything the parser does not use (options, reserved ranges, comments) is read and skipped.
const wellKnown = require('./wellKnown');

const SCALARS = new Set(['double', 'float', 'int32', 'int64', 'uint32', 'uint64', 'sint32', 'sint64', 'fixed32', 'fixed64', 'sfixed32', 'sfixed64', 'bool', 'string', 'bytes']);
const MAP_KEYS = new Set(['int32', 'int64', 'uint32', 'uint64', 'sint32', 'sint64', 'fixed32', 'fixed64', 'sfixed32', 'sfixed64', 'bool', 'string']);
const MAX_FILE_BYTES = 2 * 1024 * 1024;

class ProtoError extends Error {
  constructor(message, file, line) { super(`${file ? `${file}` : 'proto'}${line ? `:${line}` : ''}: ${message}`); this.name = 'ProtoError'; this.file = file; this.line = line; }
}

function tokenize(text, file) {
  const tokens = [];
  let i = 0; let line = 1;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === '\n') { line += 1; i += 1; continue; }
    if (/\s/.test(c)) { i += 1; continue; }
    if (c === '/' && text[i + 1] === '/') { while (i < n && text[i] !== '\n') i += 1; continue; }
    if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end === -1) throw new ProtoError('A comment is never closed.', file, line);
      line += (text.slice(i, end).match(/\n/g) || []).length; i = end + 2; continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1; let value = '';
      while (j < n && text[j] !== c) {
        if (text[j] === '\n') throw new ProtoError('A string is never closed.', file, line);
        if (text[j] === '\\' && j + 1 < n) { const e = text[j + 1]; value += e === 'n' ? '\n' : e === 't' ? '\t' : e; j += 2; } else { value += text[j]; j += 1; }
      }
      if (j >= n) throw new ProtoError('A string is never closed.', file, line);
      tokens.push({ t: 'str', v: value, line }); i = j + 1; continue;
    }
    if (/[A-Za-z_]/.test(c)) { let j = i + 1; while (j < n && /[A-Za-z0-9_]/.test(text[j])) j += 1; tokens.push({ t: 'id', v: text.slice(i, j), line }); i = j; continue; }
    if (/[0-9]/.test(c) || (c === '-' && /[0-9.]/.test(text[i + 1] || ''))) {
      let j = i + 1; while (j < n && /[0-9A-Za-z.+\-]/.test(text[j]) && !(/[+\-]/.test(text[j]) && !/[eE]/.test(text[j - 1]))) j += 1;
      tokens.push({ t: 'num', v: text.slice(i, j), line }); i = j; continue;
    }
    if ('{}[]()<>=;,.:/-+'.includes(c)) { tokens.push({ t: 'sym', v: c, line }); i += 1; continue; }
    throw new ProtoError(`Unexpected character "${c}".`, file, line);
  }
  return tokens;
}

/** Reads one file into its own structure. Names are not resolved yet. */
function parseFile(text, file = 'input.proto') {
  if (Buffer.byteLength(text, 'utf8') > MAX_FILE_BYTES) throw new ProtoError('The file is larger than 2 MB.', file, 0);
  const tokens = tokenize(text, file);
  let p = 0;
  const peek = (k = 0) => tokens[p + k];
  const fail = (message) => { throw new ProtoError(message, file, (peek() || tokens[tokens.length - 1] || {}).line || 0); };
  const next = () => { const t = tokens[p]; if (!t) fail('The file ends too early.'); p += 1; return t; };
  const isSym = (v) => peek() && peek().t === 'sym' && peek().v === v;
  const expectSym = (v) => { const t = next(); if (t.t !== 'sym' || t.v !== v) { p -= 1; fail(`Expected "${v}" but found "${t.v}".`); } return t; };
  const expectId = () => { const t = next(); if (t.t !== 'id') { p -= 1; fail(`Expected a name but found "${t.v}".`); } return t.v; };
  const fullIdent = () => { let out = ''; if (isSym('.')) { next(); out = '.'; } out += expectId(); while (isSym('.')) { next(); out += `.${expectId()}`; } return out; };
  const skipStatement = () => {
    // Skips to the end of a statement, including any { ... } or [ ... ] inside it.
    let depth = 0;
    for (;;) {
      const t = next();
      if (t.t === 'sym' && (t.v === '{' || t.v === '[' || t.v === '(')) depth += 1;
      else if (t.t === 'sym' && (t.v === '}' || t.v === ']' || t.v === ')')) depth -= 1;
      else if (t.t === 'sym' && t.v === ';' && depth <= 0) return;
      if (depth === 0 && t.t === 'sym' && t.v === '}') return;
    }
  };
  const skipBlock = () => { expectSym('{'); let depth = 1; while (depth > 0) { const t = next(); if (t.t === 'sym' && t.v === '{') depth += 1; else if (t.t === 'sym' && t.v === '}') depth -= 1; } };
  const number = () => {
    const t = next();
    if (t.t !== 'num') { p -= 1; fail(`Expected a number but found "${t.v}".`); }
    const v = /^-?0x/i.test(t.v) ? parseInt(t.v, 16) : Number(t.v);
    if (!Number.isInteger(v)) { p -= 1; fail(`"${t.v}" is not a whole number.`); }
    return v;
  };
  const skipFieldOptions = () => { if (isSym('[')) { let depth = 0; do { const t = next(); if (t.t === 'sym' && t.v === '[') depth += 1; else if (t.t === 'sym' && t.v === ']') depth -= 1; } while (depth > 0); } };

  const out = { file, syntax: 'proto2', package: '', imports: [], messages: [], enums: [], services: [] };

  const parseEnum = () => {
    const name = expectId(); expectSym('{');
    const values = {};
    while (!isSym('}')) {
      const t = peek();
      if (t.t === 'id' && (t.v === 'option' || t.v === 'reserved')) { next(); skipStatement(); continue; }
      if (isSym(';')) { next(); continue; }
      const vn = expectId(); expectSym('=');
      let neg = false; if (isSym('-')) { next(); neg = true; }
      const num = number();
      values[vn] = neg ? -num : num;
      skipFieldOptions(); expectSym(';');
    }
    expectSym('}');
    return { name, values };
  };

  const parseMessage = () => {
    const name = expectId(); expectSym('{');
    const msg = { name, fields: [], messages: [], enums: [] };
    const readField = (oneof, label) => {
      let type = fullIdent();
      let map = null;
      if (type === 'map' && isSym('<')) {
        next(); const key = fullIdent(); expectSym(','); const value = fullIdent(); expectSym('>');
        if (!MAP_KEYS.has(key)) fail(`A map key cannot be ${key}.`);
        map = { key, value }; type = 'map';
      }
      const fname = expectId(); expectSym('=');
      const number_ = number();
      let packed;
      if (isSym('[')) {
        // Only `packed` matters for the wire format; the rest of the options are skipped.
        const start = p; skipFieldOptions();
        for (let k = start; k < p - 1; k += 1) if (tokens[k].v === 'packed' && tokens[k + 2]) packed = tokens[k + 2].v === 'true';
      }
      expectSym(';');
      msg.fields.push({ name: fname, number: number_, type: map ? 'map' : type, label: label || '', repeated: label === 'repeated' || !!map, map, oneof: oneof || '', packed });
    };
    while (!isSym('}')) {
      const t = peek();
      if (isSym(';')) { next(); continue; }
      if (t.t === 'sym' && t.v === '.') { readField('', ''); continue; }   // a field whose type starts at the top: .pkg.Type
      if (t.t !== 'id') fail(`Unexpected "${t.v}" in message ${name}.`);
      if (t.v === 'message') { next(); msg.messages.push(parseMessage()); continue; }
      if (t.v === 'enum') { next(); msg.enums.push(parseEnum()); continue; }
      if (t.v === 'option' || t.v === 'reserved' || t.v === 'extensions' || t.v === 'extend') { next(); if (t.v === 'extend') { fullIdent(); skipBlock(); } else skipStatement(); continue; }
      if (t.v === 'oneof') {
        next(); const oname = expectId(); expectSym('{');
        while (!isSym('}')) { if (peek().t === 'id' && peek().v === 'option') { next(); skipStatement(); continue; } readField(oname, ''); }
        expectSym('}'); continue;
      }
      if (t.v === 'group') fail('Groups are not supported.');
      let label = '';
      if (t.v === 'repeated' || t.v === 'optional' || t.v === 'required') { next(); label = t.v; }
      readField('', label);
    }
    expectSym('}');
    return msg;
  };

  const parseService = () => {
    const name = expectId(); expectSym('{');
    const methods = [];
    while (!isSym('}')) {
      const t = peek();
      if (isSym(';')) { next(); continue; }
      if (t.t === 'id' && t.v === 'option') { next(); skipStatement(); continue; }
      if (t.t !== 'id' || t.v !== 'rpc') fail(`Unexpected "${t.v}" in service ${name}.`);
      next(); const mname = expectId(); expectSym('(');
      let clientStreaming = false; if (peek().t === 'id' && peek().v === 'stream') { next(); clientStreaming = true; }
      const input = fullIdent(); expectSym(')');
      const returns = expectId(); if (returns !== 'returns') { p -= 1; fail('Expected "returns".'); }
      expectSym('(');
      let serverStreaming = false; if (peek().t === 'id' && peek().v === 'stream') { next(); serverStreaming = true; }
      const output = fullIdent(); expectSym(')');
      if (isSym('{')) skipBlock(); else expectSym(';');
      methods.push({ name: mname, input, output, clientStreaming, serverStreaming });
    }
    expectSym('}');
    return { name, methods };
  };

  while (p < tokens.length) {
    const t = next();
    if (t.t === 'sym' && t.v === ';') continue;
    if (t.t !== 'id') { p -= 1; fail(`Unexpected "${t.v}".`); }
    if (t.v === 'syntax') { expectSym('='); const v = next(); out.syntax = v.v; if (!['proto2', 'proto3'].includes(out.syntax)) { p -= 1; fail(`Unknown syntax "${v.v}".`); } expectSym(';'); }
    else if (t.v === 'edition') skipStatement();
    else if (t.v === 'package') { out.package = fullIdent(); expectSym(';'); }
    else if (t.v === 'import') { if (peek().t === 'id' && ['public', 'weak'].includes(peek().v)) next(); const s = next(); if (s.t !== 'str') { p -= 1; fail('Expected the file name of the import in quotes.'); } out.imports.push(s.v); expectSym(';'); }
    else if (t.v === 'option') skipStatement();
    else if (t.v === 'message') out.messages.push(parseMessage());
    else if (t.v === 'enum') out.enums.push(parseEnum());
    else if (t.v === 'service') out.services.push(parseService());
    else if (t.v === 'extend') { fullIdent(); skipBlock(); }
    else { p -= 1; fail(`Unexpected "${t.v}".`); }
  }
  return out;
}

/**
 * Parses an entry file together with the files it imports and resolves every type name.
 * @param {Record<string,string>} files name -> text, for the entry and everything it imports
 * @returns {{ messages: Record<string, object>, enums: Record<string, object>, services: Record<string, object>, problems: string[], files: string[] }}
 */
function buildSchema(files, { entries } = {}) {
  const sources = { ...wellKnown.FILES, ...files };
  const parsed = new Map();
  const problems = [];
  const load = (name) => {
    if (parsed.has(name)) return;
    if (!(name in sources)) { problems.push(`The imported file ${name} was not provided.`); parsed.set(name, null); return; }
    let ast;
    try { ast = parseFile(sources[name], name); } catch (error) { problems.push(error.message); parsed.set(name, null); return; }
    parsed.set(name, ast);
    ast.imports.forEach(load);
  };
  (entries && entries.length ? entries : Object.keys(files)).forEach(load);

  const schema = { messages: {}, enums: {}, services: {}, problems, files: [...parsed.keys()].filter((k) => parsed.get(k)) };
  const known = new Set();   // every full name, to resolve against
  const register = (ast) => {
    const prefix = ast.package ? `${ast.package}.` : '';
    const walk = (msgs, enums, scope) => {
      for (const e of enums) { const full = `${scope}${e.name}`; schema.enums[full] = { name: full, file: ast.file, package: ast.package, values: e.values, byNumber: Object.fromEntries(Object.entries(e.values).map(([k, v]) => [v, k])) }; known.add(full); }
      for (const m of msgs) {
        const full = `${scope}${m.name}`;
        schema.messages[full] = { name: full, syntax: ast.syntax, fields: m.fields.map((f) => ({ ...f })), file: ast.file, package: ast.package };
        known.add(full);
        walk(m.messages, m.enums, `${full}.`);
      }
    };
    walk(ast.messages, ast.enums, prefix);
  };
  for (const ast of parsed.values()) if (ast) register(ast);

  // A name is looked up from the innermost scope outwards, as protoc does; a leading dot means "from the top".
  const resolve = (name, scope) => {
    if (SCALARS.has(name)) return name;
    if (name.startsWith('.')) return known.has(name.slice(1)) ? name.slice(1) : null;
    const parts = scope ? scope.split('.') : [];
    for (let k = parts.length; k >= 0; k -= 1) {
      const candidate = [...parts.slice(0, k), name].join('.');
      if (known.has(candidate)) return candidate;
    }
    return null;
  };
  for (const message of Object.values(schema.messages)) {
    const scope = message.name;
    for (const field of message.fields) {
      const resolveOr = (typeName, label) => { const r = resolve(typeName, scope); if (!r) problems.push(`${message.name}.${field.name}: the type ${typeName} is not defined${label ? ` (${label})` : ''}.`); return r || typeName; };
      if (field.map) field.map = { key: field.map.key, value: resolveOr(field.map.value, 'map value') };
      else if (!SCALARS.has(field.type)) field.type = resolveOr(field.type);
      field.kind = field.map ? 'map' : SCALARS.has(field.type) ? 'scalar' : schema.enums[field.type] ? 'enum' : 'message';
    }
  }
  for (const ast of parsed.values()) {
    if (!ast) continue;
    const prefix = ast.package ? `${ast.package}.` : '';
    for (const s of ast.services) {
      const full = `${prefix}${s.name}`;
      schema.services[full] = {
        name: full, file: ast.file, package: ast.package,
        methods: s.methods.map((m) => {
          const input = resolve(m.input, full) || resolve(m.input, ast.package); const output = resolve(m.output, full) || resolve(m.output, ast.package);
          if (!input) problems.push(`${full}.${m.name}: the request type ${m.input} is not defined.`);
          if (!output) problems.push(`${full}.${m.name}: the response type ${m.output} is not defined.`);
          return { ...m, input: input || m.input, output: output || m.output };
        }),
      };
    }
  }
  return schema;
}

module.exports = { parseFile, buildSchema, ProtoError, SCALARS, MAP_KEYS };
