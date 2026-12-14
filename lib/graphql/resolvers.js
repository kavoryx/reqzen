// Resolver annotation scanner (step S23): static analysis of Java, Kotlin and TypeScript resolver classes.
//
//   scanResolvers(files, resolverRules) -> { operations, fieldFetchers, dataLoaders, diagnostics }
//
// files: [{ path, text }]. resolverRules: the validated "resolvers" block of a graphql rule set (lib/graphql/rules.js).
// The scanner collects each method's WHOLE annotation stack (above and below the operation annotation, order does not
// matter), resolves the field name (explicit argument, generated constant, method name), reads argument names and
// nullability, permissions (literal or dynamic), visibility, deprecation and the doc comment. It never throws: anything
// it cannot read becomes a diagnostic.
const { compilePattern } = require('./rules');

const MAX_FILE = 512 * 1024;
const MAX_DIAGNOSTICS = 200;
const CLASS_WORDS = /\b(class|interface|object|enum|record)\b/;

// Replace comments and the inside of string literals with spaces (keeping offsets and newlines) so brackets and
// annotations inside them are never mistaken for code. Doc comments are returned separately.
function mask(text) {
  const out = text.split('');
  const docs = [];
  let i = 0;
  const n = text.length;
  const blank = (from, to) => { for (let k = from; k < to; k += 1) if (out[k] !== '\n') out[k] = ' '; };
  while (i < n) {
    const c = text[i];
    const d = text[i + 1];
    if (c === '/' && d === '/') { let j = i; while (j < n && text[j] !== '\n') j += 1; blank(i, j); i = j; continue; }
    if (c === '/' && d === '*') {
      const end = text.indexOf('*/', i + 2);
      const j = end === -1 ? n : end + 2;
      if (text[i + 2] === '*') docs.push({ start: i, end: j, text: text.slice(i, j) });
      blank(i, j);
      i = j;
      continue;
    }
    if (c === '"' && text.startsWith('"""', i)) {
      const end = text.indexOf('"""', i + 3);
      const j = end === -1 ? n : end + 3;
      blank(i + 3, Math.max(i + 3, j - 3));
      i = j;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < n && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1;
      blank(i + 1, Math.min(j, n));
      i = j + 1;
      continue;
    }
    i += 1;
  }
  return { masked: out.join(''), docs };
}

function matching(masked, open, closeChar) {
  const openChar = masked[open];
  let depth = 0;
  for (let i = open; i < masked.length; i += 1) {
    if (masked[i] === openChar) depth += 1;
    else if (masked[i] === closeChar) { depth -= 1; if (depth === 0) return i; }
  }
  return -1;
}

function lineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) if (text[i] === '\n') starts.push(i + 1);
  return starts;
}
function lineAt(starts, offset) {
  let lo = 0; let hi = starts.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= offset) lo = mid; else hi = mid - 1; }
  return lo + 1;
}

const NAME_AT = /^@(?:[A-Za-z_]\w*:)?([A-Za-z_][\w.]*)/;

// Reads "@Name(args)" at index i. Returns null when i is not an annotation (for example "@interface").
function readAnnotation(masked, original, i) {
  const m = NAME_AT.exec(masked.slice(i, i + 200));
  if (!m || m[1] === 'interface') return null;
  let end = i + m[0].length;
  let args = '';
  let k = end;
  while (k < masked.length && (masked[k] === ' ' || masked[k] === '\t')) k += 1;
  if (masked[k] === '(') {
    const close = matching(masked, k, ')');
    if (close !== -1) { args = original.slice(k + 1, close); end = close + 1; }
  }
  const name = m[1].split('.').pop();
  return { name, args, start: i, end };
}

function splitTop(text, separator = ',') {
  const parts = [];
  let depth = 0; let last = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if ('([{<'.includes(c)) depth += 1;
    else if (')]}>'.includes(c)) depth = Math.max(0, depth - 1);
    else if (c === separator && depth === 0) { parts.push(text.slice(last, i)); last = i + 1; }
  }
  parts.push(text.slice(last));
  return parts.map((p) => p.trim()).filter(Boolean);
}

function unquote(value) {
  const m = /^\s*(["'`])((?:\\.|(?!\1).)*)\1\s*$/s.exec(value);
  return m ? m[2] : null;
}

// Reads one named argument from "a = 1, field = DgsConstants.QUERY.Orders" or "field: 'x'" (also inside an options object).
function readArgument(argsText, argName) {
  if (!argName) return null;
  for (const part of splitTop(argsText)) {
    const m = new RegExp(`^${argName}\\s*[=:]\\s*([\\s\\S]+)$`).exec(part);
    if (m) return m[1].trim();
  }
  const nested = new RegExp(`\\b${argName}\\s*[:=]\\s*("(?:\\\\.|[^"])*"|'(?:\\\\.|[^'])*'|[A-Za-z_][\\w.]*)`).exec(argsText);
  return nested ? nested[1] : null;
}
function firstPositional(argsText) {
  const first = splitTop(argsText)[0];
  if (!first || /^[A-Za-z_]\w*\s*=/.test(first)) return null;
  return unquote(first) !== null ? first : null;
}

const lowerFirst = (s) => (s ? s[0].toLowerCase() + s.slice(1) : s);
const capitalise = (s) => (s ? s[0].toUpperCase() + s.slice(1).toLowerCase() : s);

// Turns an argument value into a field or type name: a string literal, or a generated constant such as
// DgsConstants.QUERY.Orders (-> orders) or DgsConstants.ORDER.TYPE_NAME (-> Order, best-effort case).
function resolveName(raw, constants, kind) {
  if (!raw) return { name: null };
  const literal = unquote(raw);
  if (literal !== null) return { name: literal };
  const ref = raw.trim();
  if (constants && constants.holder) {
    const parts = ref.split('.').map((s) => s.trim());
    const h = parts.indexOf(constants.holder);
    if (h !== -1) {
      const rest = parts.slice(h + 1);
      if (kind === 'type' && rest.length === 2 && rest[1] === 'TYPE_NAME') return { name: capitalise(rest[0]), constant: ref, guessed: true };
      if (kind === 'field' && rest.length === 2) {
        const field = constants.nameTransform === 'lowerFirst' ? lowerFirst(rest[1]) : rest[1];
        return { name: field, constant: ref };
      }
      if (kind === 'field' && rest.length === 3 && rest[1] === 'TYPE_NAME') return { name: null, constant: ref };
    }
  }
  return { name: null, constant: ref };
}

function cleanJavadoc(raw) {
  const lines = raw.replace(/^\/\*\*/, '').replace(/\*\/$/, '').split('\n').map((l) => l.replace(/^\s*\*? ?/, ''));
  const kept = [];
  for (const line of lines) { if (/^\s*@\w+/.test(line)) break; kept.push(line); }
  return kept.join('\n').replace(/\{@(?:code|link|literal)\s+([^}]*)\}/g, '$1').replace(/<\/?[a-zA-Z][^>]*>/g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
}
function firstSentence(text) {
  const flat = text.replace(/\s+/g, ' ').trim();
  const m = /^(.+?[.!?])(?:\s|$)/.exec(flat);
  return (m ? m[1] : flat).slice(0, 300);
}

function safeCompile(pattern, flags = '') {
  try {
    const re = compilePattern(pattern);
    return new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}${flags}`);
  } catch { return null; }
}

function readPermissions(stack, rules) {
  const permissions = [];
  let dynamic = false;
  let expression = '';
  for (const rule of rules.permissions || []) {
    for (const ann of stack.filter((a) => a.name === rule.annotation)) {
      expression = ann.args.replace(/\s+/g, ' ').trim().slice(0, 200);
      let found = 0;
      for (const pattern of rule.valuePatterns || []) {
        const re = safeCompile(pattern, 'g');
        if (!re) continue;
        for (const m of ann.args.matchAll(re)) { if (m[1] && !permissions.includes(m[1])) permissions.push(m[1]); found += 1; }
      }
      const dynamicHit = (rule.dynamicPatterns || []).some((pattern) => { const re = safeCompile(pattern); return re ? re.test(ann.args) : false; });
      // An annotation with no literal permission in it is computed at runtime.
      if (dynamicHit || found === 0) dynamic = true;
    }
  }
  return { permissions, dynamic, expression };
}

function readParameters(paramText, paramOriginal, rules) {
  const args = [];
  const maskedParts = splitTop(paramText);
  const originalParts = splitTop(paramOriginal);
  maskedParts.forEach((part, index) => {
    const original = originalParts[index] || part;
    const anns = [];
    let rest = part;
    let restOriginal = original;
    for (;;) {
      const at = rest.search(/@/);
      if (at === -1) break;
      const ann = readAnnotation(rest, restOriginal, at);
      if (!ann) { rest = rest.slice(at + 1); restOriginal = restOriginal.slice(at + 1); continue; }
      anns.push(ann);
      rest = rest.slice(0, ann.start) + ' '.repeat(ann.end - ann.start) + rest.slice(ann.end);
      restOriginal = restOriginal.slice(0, ann.start) + ' '.repeat(ann.end - ann.start) + restOriginal.slice(ann.end);
    }
    const rule = (rules.argumentAnnotations || []).find((r) => anns.some((a) => a.name === r.annotation));
    if (!rule) return;
    const ann = anns.find((a) => a.name === rule.annotation);
    const tokens = rest.replace(/\b(final|val|var|vararg)\b/g, ' ').trim();
    let parameter = '';
    let type = '';
    const kotlin = /^([A-Za-z_]\w*)\s*:\s*([\s\S]+)$/.exec(tokens);
    if (kotlin) { parameter = kotlin[1]; type = kotlin[2].trim(); } else {
      const java = /^([\s\S]+?)\s+([A-Za-z_]\w*)\s*$/.exec(tokens);
      if (java) { type = java[1].trim(); parameter = java[2]; }
    }
    let name = null;
    const named = readArgument(ann.args, rule.nameArgument);
    if (named) name = unquote(named);
    if (name === null) { const pos = firstPositional(ann.args); if (pos) name = unquote(pos); }
    if (!name && rule.nameFallback === 'parameterName') name = parameter;
    if (!name) return;
    const names = anns.map((a) => a.name);
    const nn = rules.nullabilityAnnotations || { required: [], optional: [] };
    let required = null;
    if (names.some((x) => (nn.required || []).includes(x))) required = true;
    else if (names.some((x) => (nn.optional || []).includes(x)) || /\?$/.test(type)) required = false;
    else if (kotlin) required = true;
    args.push({ name, parameter, type: type.replace(/\s+/g, ' ').slice(0, 100), required });
  });
  return args;
}

function scanFile(file, rules, out) {
  const { path: filePath } = file;
  const original = String(file.text || '').replace(/\r\n?/g, '\n');
  const { masked, docs } = mask(original);
  const starts = lineStarts(original);
  const diag = (line, message) => { if (out.diagnostics.length < MAX_DIAGNOSTICS) out.diagnostics.push({ file: filePath, line, message }); };
  const classMarkers = rules.classMarkers || [];
  const operationsByAnnotation = new Map((rules.operations || []).filter((o) => o.annotation).map((o) => [o.annotation, o]));
  const markerOperations = (rules.operations || []).filter((o) => o.marker);
  const fetcherRules = new Map((rules.fieldFetchers || []).map((f) => [f.annotation, f]));
  const classes = [];
  const seenMethods = new Set();
  let i = 0;
  let guard = 0;
  while (i < masked.length && guard < 200000) {
    guard += 1;
    const at = masked.indexOf('@', i);
    if (at === -1) break;
    const first = readAnnotation(masked, original, at);
    if (!first) { i = at + 1; continue; }
    // Collect the whole stack of consecutive annotations.
    const stack = [first];
    let cursor = first.end;
    for (;;) {
      let k = cursor;
      while (k < masked.length && /\s/.test(masked[k])) k += 1;
      if (masked[k] !== '@') { cursor = k; break; }
      const next = readAnnotation(masked, original, k);
      if (!next) { cursor = k; break; }
      stack.push(next);
      cursor = next.end;
    }
    // The declaration head: everything up to "(", "{", ";" or "=".
    let end = cursor;
    while (end < masked.length && !'({;='.includes(masked[end]) && end - cursor < 400) end += 1;
    const head = masked.slice(cursor, end);
    const terminator = masked[end];
    const stackLine = lineAt(starts, first.start);
    // Class declaration?
    if (CLASS_WORDS.test(head) && terminator !== '(' || (CLASS_WORDS.test(head) && /\b(class|object|record)\b/.test(head))) {
      let bodyOpen = end;
      while (bodyOpen < masked.length && masked[bodyOpen] !== '{' && masked[bodyOpen] !== ';' && bodyOpen - end < 2000) bodyOpen += 1;
      const close = masked[bodyOpen] === '{' ? matching(masked, bodyOpen, '}') : -1;
      const names = stack.map((a) => a.name);
      const fullHead = masked.slice(cursor, bodyOpen);
      const markers = classMarkers.filter((m) => names.includes(m) || new RegExp(`(?:\\bimplements\\b|\\bextends\\b|:)[^{]*\\b${m}\\b`).test(fullHead));
      const className = (/\b(?:class|object|record|interface)\s+([A-Za-z_]\w*)/.exec(head) || [])[1] || '';
      const doc = docs.find((d) => d.end <= first.start && /^\s*$/.test(masked.slice(d.end, first.start)));
      const entry = { name: className, markers, end: close === -1 ? masked.length : close, stack, line: stackLine, javadoc: doc ? cleanJavadoc(doc.text) : '' };
      classes.push(entry);
      if (names.some((x) => (rules.dataLoaderMarkers || []).includes(x))) out.dataLoaders.push({ className, file: filePath, line: stackLine });
      i = Math.max(cursor, first.end);
      continue;
    }
    if (terminator !== '(' || /\b(val|var|const|new|return)\b/.test(head) || /[}]/.test(head)) { i = Math.max(first.end, cursor); continue; }
    const nameMatch = /([A-Za-z_]\w*)\s*$/.exec(head);
    const close = matching(masked, end, ')');
    if (!nameMatch || close === -1) { i = Math.max(first.end, cursor); continue; }
    const method = nameMatch[1];
    seenMethods.add(end);
    const owner = [...classes].reverse().find((c) => c.end >= first.start && c.markers.length > 0);
    const paramsMasked = masked.slice(end + 1, close);
    const paramsOriginal = original.slice(end + 1, close);
    i = close + 1;
    if (!owner) continue;
    const names = stack.map((a) => a.name);
    const perms = readPermissions(stack, rules);
    const doc = docs.find((d) => d.end <= first.start && /^\s*$/.test(masked.slice(d.end, first.start)));
    const javadoc = doc ? cleanJavadoc(doc.text) : '';
    const visibilityRule = (rules.visibilityMarkers || []).find((v) => names.includes(v.annotation));
    const common = {
      method, className: owner.name, annotations: names,
      permissions: perms.permissions, permissionExpression: perms.expression, dynamicPermission: perms.dynamic,
      visibility: visibilityRule ? visibilityRule.visibility : '',
      deprecated: names.some((x) => (rules.deprecatedMarkers || []).includes(x)),
      javadoc, javadocSummary: firstSentence(javadoc),
    };
    const hits = stack.filter((a) => operationsByAnnotation.has(a.name));
    for (const ann of hits) {
      const rule = operationsByAnnotation.get(ann.name);
      let resolved = resolveName(readArgument(ann.args, rule.fieldArgument) || firstPositional(ann.args), rules.fieldConstantResolution, 'field');
      if (!resolved.name) {
        if (resolved.constant) diag(lineAt(starts, ann.start), `Could not resolve the constant ${resolved.constant}; using the method name ${method}.`);
        resolved = { name: rule.fieldFallback === 'methodName' ? method : null, constant: resolved.constant };
      }
      if (!resolved.name) { diag(lineAt(starts, ann.start), `${method}: the field name could not be determined.`); continue; }
      out.operations.push({ type: rule.type, field: resolved.name, ...common, args: readParameters(paramsMasked, paramsOriginal, rules), source: { file: filePath, line: lineAt(starts, ann.start) }, fieldFromConstant: Boolean(resolved.constant), confidence: rules.confidence || 'high' });
    }
    if (hits.length === 0 && markerOperations.length > 0) {
      const marker = markerOperations.find((m) => owner.markers.includes(m.marker));
      const headText = masked.slice(cursor, end);
      if (marker && !/\b(private|protected|internal)\b/.test(headText) && /\bfun\b/.test(headText) || (marker && !/\b(private|protected|internal)\b/.test(headText) && /^\s*(public\s+)?[\w<>\[\],\s?]+\s+\w+\s*$/.test(headText))) {
        out.operations.push({ type: marker.type, field: method, ...common, args: readParameters(paramsMasked, paramsOriginal, rules), source: { file: filePath, line: lineAt(starts, first.start) }, fieldFromConstant: false, confidence: 'best-effort' });
      }
    }
    for (const ann of stack.filter((a) => fetcherRules.has(a.name))) {
      const rule = fetcherRules.get(ann.name);
      let parent = resolveName(readArgument(ann.args, rule.parentTypeArgument), rules.fieldConstantResolution, 'type');
      if (!parent.name && !rule.parentTypeArgument) {
        const fromClass = owner.stack.map((a) => /=>\s*\[?\s*([A-Za-z_]\w*)/.exec(a.args)).find(Boolean);
        if (fromClass) parent = { name: fromClass[1] };
      }
      if (!parent.name) { diag(lineAt(starts, ann.start), `${method}: the parent type of this field fetcher could not be determined.`); continue; }
      let field = resolveName(readArgument(ann.args, rule.fieldArgument) || firstPositional(ann.args), rules.fieldConstantResolution, 'field');
      if (!field.name) field = { name: rule.fieldFallback === 'methodName' ? method : null };
      if (!field.name) { diag(lineAt(starts, ann.start), `${method}: the field of this field fetcher could not be determined.`); continue; }
      out.fieldFetchers.push({ parentType: parent.name, parentTypeConstant: parent.constant || '', parentTypeGuessed: Boolean(parent.guessed), field: field.name, ...common, args: readParameters(paramsMasked, paramsOriginal, rules), batched: (rules.dataLoaderMarkers || []).includes(ann.name), source: { file: filePath, line: lineAt(starts, ann.start) } });
    }
  }
  // Marker interfaces (Kotlin): public functions of a class that implements the marker are operations, annotated or not.
  if (markerOperations.length > 0) {
    const classRe = /\b(?:class|object)\s+([A-Za-z_]\w*)[^{;=]*?(?::|\bimplements\b)([^{;=]*)\{/g;
    for (const m of masked.matchAll(classRe)) {
      const marker = markerOperations.find((o) => new RegExp(`\\b${o.marker}\\b`).test(m[2]));
      if (!marker) continue;
      const open = m.index + m[0].length - 1;
      const close = matching(masked, open, '}');
      const body = masked.slice(open + 1, close === -1 ? masked.length : close);
      const funRe = /(^|\n)([ \t]*(?:(?:public|override|suspend|open)\s+)*)fun\s+(?:<[^>]*>\s*)?([A-Za-z_]\w*)\s*\(/g;
      for (const f of body.matchAll(funRe)) {
        const paren = open + 1 + f.index + f[0].length - 1;
        if (seenMethods.has(paren)) continue;
        const closeParen = matching(masked, paren, ')');
        if (closeParen === -1) continue;
        // Skip nested depth: a fun inside another function body is not a field.
        const before = masked.slice(open + 1, paren);
        const depth = (before.match(/\{/g) || []).length - (before.match(/\}/g) || []).length;
        if (depth !== 0) continue;
        const perms = readPermissions([], rules);
        out.operations.push({
          type: marker.type, field: f[3], method: f[3], className: m[1], annotations: [], permissions: perms.permissions, permissionExpression: '', dynamicPermission: false,
          visibility: '', deprecated: false, javadoc: '', javadocSummary: '',
          args: [], source: { file: filePath, line: lineAt(starts, paren) }, fieldFromConstant: false, confidence: 'best-effort',
        });
      }
    }
  }
}

function scanResolvers(files, resolverRules) {
  const out = { operations: [], fieldFetchers: [], dataLoaders: [], diagnostics: [] };
  const rules = resolverRules && typeof resolverRules === 'object' ? resolverRules : null;
  if (!rules) return out;
  const extensions = new Set((rules.fileExtensions || []).map((e) => e.toLowerCase()));
  const skip = rules.skipFilePattern ? safeCompile(rules.skipFilePattern) : null;
  for (const file of Array.isArray(files) ? files : []) {
    if (!file || typeof file.path !== 'string' || typeof file.text !== 'string') continue;
    const dot = file.path.lastIndexOf('.');
    if (dot === -1 || !extensions.has(file.path.slice(dot).toLowerCase())) continue;
    if (skip && skip.test(file.path.replace(/\\/g, '/'))) continue;
    if (file.text.length > MAX_FILE) { out.diagnostics.push({ file: file.path, line: 1, message: 'The file is too large to scan.' }); continue; }
    try {
      scanFile(file, rules, out);
    } catch (error) {
      out.diagnostics.push({ file: file.path, line: 1, message: `The file could not be read as source code (${error instanceof Error ? error.message : 'unknown error'}).` });
    }
  }
  return out;
}

module.exports = { scanResolvers, mask, readAnnotation, readArgument, resolveName, cleanJavadoc };
