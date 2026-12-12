// GraphQL document generator (steps S27/S28). Pure ES module: imported by the UI, the main process (dynamic import) and tests.
//
//   buildDocument({ operationType, field, args, selection, operationName, includeTypename }) -> { query, variables, operationName, problems }
//
//   args:      [{ name, typeRef, value, required, hasDefault }]   typeRef is the declared type, e.g. "[Sort!]!"
//              An argument is sent only when it has a value. An unset optional argument (or one with a default) is left out
//              completely, so the server's own default applies. An unset required argument is declared but gets no variable value;
//              the caller's validation reports it before sending.
//   selection: [{ name, children?: [...] }]  only the selected fields, nested
//   Output is deterministic with two-space indentation.

const NAME = /^[_A-Za-z][_0-9A-Za-z]*$/;
const TYPE_REF = /^(\[+)?[_A-Za-z][_0-9A-Za-z]*!?(\]!?)*$/;
const OPERATION_TYPES = ['query', 'mutation', 'subscription'];

export function pascalCase(value) {
  const text = String(value || '');
  return text ? text[0].toUpperCase() + text.slice(1) : '';
}

const isSet = (value) => value !== undefined && value !== null && value !== '' && !(Array.isArray(value) && value.length === 0);

function selectionText(fields, depth, includeTypename, problems) {
  const pad = '  '.repeat(depth);
  const lines = [];
  for (const f of Array.isArray(fields) ? fields : []) {
    if (!f || !NAME.test(String(f.name))) { problems.push(`"${f && f.name}" is not a valid field name.`); continue; }
    const children = Array.isArray(f.children) ? f.children : [];
    if (children.length > 0 || f.composite) {
      const inner = selectionText(children, depth + 1, includeTypename, problems);
      lines.push(`${pad}${f.name} {`);
      if (includeTypename) lines.push(`${pad}  __typename`);
      lines.push(...inner, `${pad}}`);
    } else {
      lines.push(`${pad}${f.name}`);
    }
  }
  return lines;
}

export function buildDocument(input) {
  const problems = [];
  const { operationType, field, args, selection, includeTypename } = input && typeof input === 'object' ? input : {};
  const type = OPERATION_TYPES.includes(operationType) ? operationType : 'query';
  if (!NAME.test(String(field || ''))) problems.push('The field name is not valid.');
  const requestedName = input && typeof input.operationName === 'string' ? input.operationName : '';
  const operationName = NAME.test(requestedName) ? requestedName : pascalCase(field);
  const used = [];
  for (const a of Array.isArray(args) ? args : []) {
    if (!a || !NAME.test(String(a.name))) { problems.push(`"${a && a.name}" is not a valid argument name.`); continue; }
    if (!TYPE_REF.test(String(a.typeRef))) { problems.push(`The type of ${a.name} is not valid.`); continue; }
    // Required arguments without a default are always declared; everything else only when a value was given.
    const send = isSet(a.value) || (a.required === true && a.hasDefault !== true);
    if (send) used.push(a);
  }
  const variables = {};
  for (const a of used) if (isSet(a.value)) variables[a.name] = a.value;
  const declarations = used.map((a) => `$${a.name}: ${a.typeRef}`).join(', ');
  const callArgs = used.map((a) => `${a.name}: $${a.name}`).join(', ');
  const body = selectionText(selection, 2, Boolean(includeTypename), problems);
  const head = `${type} ${operationName}${declarations ? `(${declarations})` : ''} {`;
  const call = `  ${field}${callArgs ? `(${callArgs})` : ''}`;
  const lines = [head];
  if (body.length > 0 || includeTypename) {
    lines.push(`${call} {`);
    if (includeTypename) lines.push('    __typename');
    lines.push(...body, '  }');
  } else {
    lines.push(call);
  }
  lines.push('}');
  return { query: lines.join('\n'), variables, operationName, problems };
}

// --- Validation (step S28) --------------------------------------------------------------------------------------------
// validateDocument(query, { schema, root }) checks an operation text against the compact schema stored in a snapshot:
//   schema: { types: { Name: { kind, fields: [{ name, type, args? }], values? } } }
//   root:   { type: 'query', field: 'orders', returnType: 'OrderPage', arguments: [{ name, typeRef, required }] }
// It returns a list of problems (empty when the document is valid for this operation). It never throws.

function tokens(text) {
  const out = [];
  const re = /\s+|#[^\n]*|,|("(?:\\.|[^"\\])*")|([_A-Za-z][_0-9A-Za-z]*)|(-?\d[\d.eE+-]*)|([!$():=@[\]{|}])|(\S)/gy;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m[1] !== undefined) out.push({ t: 'string', v: m[1] });
    else if (m[2] !== undefined) out.push({ t: 'name', v: m[2] });
    else if (m[3] !== undefined) out.push({ t: 'number', v: m[3] });
    else if (m[4] !== undefined) out.push({ t: 'punct', v: m[4] });
    else if (m[5] !== undefined) out.push({ t: 'bad', v: m[5] });
  }
  return out;
}

const bareType = (ref) => String(ref || '').replace(/[[\]!]/g, '');

export function validateDocument(query, context) {
  const problems = [];
  const { schema, root } = context && typeof context === 'object' ? context : {};
  const types = (schema && schema.types) || {};
  const toks = tokens(String(query || ''));
  let i = 0;
  const peek = () => toks[i];
  const isP = (v) => peek() && peek().t === 'punct' && peek().v === v;
  const bad = (message) => { problems.push(message); };
  const skipValue = () => {
    const t = peek();
    if (!t) return;
    if (t.t === 'punct' && (t.v === '[' || t.v === '{')) {
      const close = t.v === '[' ? ']' : '}';
      let depth = 0;
      do { if (isP(t.v)) depth += 1; else if (isP(close)) depth -= 1; i += 1; } while (depth > 0 && peek());
      return;
    }
    if (t.t === 'punct' && t.v === '$') { i += 2; return; }
    i += 1;
  };

  if (!peek() || peek().t !== 'name' || !['query', 'mutation', 'subscription'].includes(peek().v)) { bad('The document must start with query, mutation or subscription.'); return problems; }
  if (root && peek().v !== root.type) bad(`The document is a ${peek().v} but the operation is a ${root.type}.`);
  i += 1;
  if (peek() && peek().t === 'name') i += 1; // operation name
  const declared = new Map();
  if (isP('(')) {
    i += 1;
    while (peek() && !isP(')')) {
      if (!isP('$')) { bad('Expected a $variable declaration.'); break; }
      i += 1;
      const name = peek() && peek().v; i += 1;
      if (!isP(':')) { bad(`Variable $${name} has no type.`); break; }
      i += 1;
      let ref = '';
      while (peek() && !(isP(')') || isP('$') || isP('=')) ) { ref += peek().v; i += 1; if (peek() && peek().t === 'name' && !/[[!]$/.test(ref) && !/^\[*$/.test(ref)) break; }
      if (isP('=')) { i += 1; skipValue(); }
      const type = bareType(ref);
      if (!(type in types)) bad(`Variable $${name} has the unknown type ${type || '(none)'}.`);
      declared.set(name, ref);
    }
    if (isP(')')) i += 1; else bad('The variable list is not closed.');
  }
  const used = new Set();
  const readArgs = (spec, where) => {
    const given = new Set();
    if (isP('(')) {
      i += 1;
      while (peek() && !isP(')')) {
        const name = peek().v; i += 1;
        if (!isP(':')) { bad(`Argument ${name} of ${where} has no value.`); break; }
        i += 1;
        if (isP('$')) { used.add(peek() && toks[i + 1] && toks[i + 1].v); }
        skipValue();
        given.add(name);
        if (spec && !spec.some((a) => a.name === name)) bad(`${where} has no argument "${name}".`);
      }
      if (isP(')')) i += 1;
    }
    for (const a of spec || []) if (a.required && !given.has(a.name)) bad(`${where} needs the required argument "${a.name}".`);
  };
  const readSelection = (typeName, path) => {
    const def = types[typeName];
    if (!isP('{')) return;
    i += 1;
    let count = 0;
    while (peek() && !isP('}')) {
      if (peek().t !== 'name') { bad(`Unexpected "${peek().v}" in the selection of ${path}.`); i += 1; continue; }
      const name = peek().v; i += 1;
      count += 1;
      if (name === '__typename') continue;
      const field = def && def.fields ? def.fields.find((f) => f.name === name) : null;
      if (!field) bad(`${path} has no field "${name}".`);
      readArgs(field && field.args ? field.args.map((a) => ({ name: a.name, required: a.nonNull && a.default === undefined })) : null, `${path}.${name}`);
      const child = field ? types[field.type] : null;
      const composite = child && ['object', 'interface', 'union'].includes(child.kind);
      if (isP('{')) {
        if (field && !composite) bad(`${path}.${name} is a plain value and cannot have a selection.`);
        readSelection(field ? field.type : '', `${path}.${name}`);
      } else if (composite) bad(`${path}.${name} needs a selection of its fields.`);
    }
    if (isP('}')) i += 1; else bad(`The selection of ${path} is not closed.`);
    if (count === 0) bad(`The selection of ${path} is empty.`);
  };
  if (!isP('{')) { bad('Expected { after the operation header.'); return problems; }
  i += 1;
  const field = peek() && peek().t === 'name' ? peek().v : '';
  if (!field) { bad('The operation has no field.'); return problems; }
  i += 1;
  if (root && field !== root.field) bad(`The document asks for "${field}" but the operation is "${root.field}".`);
  readArgs(root ? root.arguments : null, field);
  const composite = root && types[root.returnType] && ['object', 'interface', 'union'].includes(types[root.returnType].kind);
  if (isP('{')) {
    if (root && !composite) bad(`${field} returns a plain value and cannot have a selection.`);
    readSelection(root ? root.returnType : '', field);
  } else if (composite) bad(`${field} needs a selection of its fields.`);
  if (isP('}')) i += 1; else bad('The operation is not closed.');
  for (const name of used) if (name && !declared.has(name)) bad(`The variable $${name} is used but not declared.`);
  for (const name of declared.keys()) if (!used.has(name)) bad(`The variable $${name} is declared but not used.`);
  return problems;
}
