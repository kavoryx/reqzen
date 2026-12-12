// Exports built from the catalog, with accepted suggestions applied (step S46). Each builder has a validator, and the app refuses to save a
// file its own validator rejects. Everything is built offline from the stored scan; no operation is sent anywhere.
//   toLlmsTxt(operations, { title, edits }) -> string       (llms.txt layout: H1, blockquote, H2 sections of list items)
//   toToolDefinitions(operations, { edits }) -> [tool]      (name, description, JSON-Schema input, behaviour hints)
//   toOpenApi(operations, { title, version, edits }) -> doc (OpenAPI 3.0.3, one document per call)
const { view, WEIGHTS } = require('./rules');
const { applyEdits } = require('./edits');
const { scoreCatalog } = require('./score');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const oneLine = (s) => String(s || '').replace(/\s+/g, ' ').trim();
const prepared = (operations, edits = {}) => (Array.isArray(operations) ? operations : []).filter(isObject).map((o) => applyEdits(o, edits[o.revisionId || o.operationId]));
const rest = (op) => { const v = view(op); return !v.graphql && v.method && v.path; };

function toLlmsTxt(operations, { title = 'API', edits = {} } = {}) {
  const ops = prepared(operations, edits).filter(rest);
  const byService = new Map();
  for (const op of ops) { const k = op.serviceName || 'Service'; if (!byService.has(k)) byService.set(k, []); byService.get(k).push(op); }
  const score = scoreCatalog(ops).overall;
  const out = [`# ${oneLine(title) || 'API'}`, '', `> ${ops.length} operations in ${byService.size} service${byService.size === 1 ? '' : 's'}. Agent-readiness score ${score}/100. Generated offline by Reqzen from the scanned contract.`, ''];
  for (const [service, list] of [...byService].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    out.push(`## ${oneLine(service)}`, '');
    for (const op of list.sort((a, b) => (view(a).path + view(a).method < view(b).path + view(b).method ? -1 : 1))) {
      const v = view(op);
      const note = oneLine(v.summary || v.description) || 'No description.';
      out.push(`- \`${v.method} ${v.path}\`: ${note}${op.lifecycleStatus === 'DEPRECATED' ? ' (deprecated)' : ''}`);
    }
    out.push('');
  }
  return `${out.join('\n').trimEnd()}\n`;
}

function validateLlmsTxt(text) {
  const problems = [];
  const lines = String(text).split('\n');
  if (!/^# \S/.test(lines[0] || '')) problems.push('The first line must be a "# Title" heading.');
  if (!lines.some((l) => /^> \S/.test(l))) problems.push('There must be a "> summary" line.');
  if (!lines.some((l) => /^## \S/.test(l))) problems.push('There must be at least one "## Section".');
  lines.forEach((l, i) => { if (/^- /.test(l) && !/^- `[A-Z]+ \/[^`]*`: \S/.test(l)) problems.push(`Line ${i + 1} is not a "- \`METHOD /path\`: note" item.`); });
  return problems;
}

const toolName = (v, used) => {
  const raw = (v.operationId || `${v.method}_${v.path}`).replace(/[{}]/g, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 56) || 'operation';
  let name = raw; let n = 2;
  while (used.has(name)) name = `${raw}_${n++}`;
  used.add(name);
  return name;
};

function toToolDefinitions(operations, { edits = {} } = {}) {
  const used = new Set();
  return prepared(operations, edits).filter(rest).map((op) => {
    const v = view(op);
    const properties = {};
    const required = [];
    const map = {};
    for (const p of v.params) {
      let key = p.name; if (properties[key]) key = `${p.in}_${p.name}`;
      const schema = isObject(p.schema) ? p.schema : {};
      properties[key] = { type: ['string', 'number', 'integer', 'boolean', 'array', 'object'].includes(schema.type || p.type) ? (schema.type || p.type) : 'string', description: oneLine(p.description) || `The ${p.name} ${p.in || 'query'} parameter.` };
      if (Array.isArray(schema.enum) && schema.enum.length) properties[key].enum = schema.enum.slice(0, 50);
      if (p.required === true || p.in === 'path') required.push(key);
      map[key] = p.in || 'query';
    }
    if (v.body) { properties.body = { type: 'object', description: oneLine(v.body.description) || 'The request body.' }; if (v.body.required === true) required.push('body'); map.body = 'body'; }
    const method = v.method;
    return {
      name: toolName(v, used),
      description: oneLine(`${v.summary} ${v.description && v.description !== v.summary ? v.description : ''}`).slice(0, 1000) || `${method} ${v.path}`,
      inputSchema: { type: 'object', properties, required, additionalProperties: false },
      annotations: { readOnlyHint: ['GET', 'HEAD', 'OPTIONS'].includes(method), destructiveHint: method === 'DELETE', idempotentHint: ['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE'].includes(method), openWorldHint: true },
      'x-reqzen': { method, path: v.path, in: map },
    };
  });
}

function validateToolDefinitions(tools) {
  const problems = [];
  if (!Array.isArray(tools)) return ['Tool definitions must be a list.'];
  const names = new Set();
  tools.forEach((t, i) => {
    const at = `Tool ${i + 1}`;
    if (!isObject(t)) { problems.push(`${at} is not an object.`); return; }
    if (typeof t.name !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(t.name)) problems.push(`${at} has an invalid name.`);
    else if (names.has(t.name)) problems.push(`${at} repeats the name ${t.name}.`); else names.add(t.name);
    if (typeof t.description !== 'string' || !t.description.trim()) problems.push(`${at} has no description.`);
    const s = t.inputSchema;
    if (!isObject(s) || s.type !== 'object' || !isObject(s.properties) || !Array.isArray(s.required)) problems.push(`${at} has an invalid input schema.`);
    else for (const r of s.required) if (!Object.prototype.hasOwnProperty.call(s.properties, r)) problems.push(`${at} requires ${r}, which is not a property.`);
    if (!isObject(t.annotations) || ['readOnlyHint', 'destructiveHint', 'idempotentHint'].some((k) => typeof t.annotations[k] !== 'boolean')) problems.push(`${at} has invalid behaviour hints.`);
  });
  return problems;
}

function toOpenApi(operations, { title = 'API', version = '1.0.0', edits = {} } = {}) {
  const paths = {};
  const ids = new Set();
  for (const op of prepared(operations, edits).filter(rest)) {
    const v = view(op);
    const method = v.method.toLowerCase();
    if (!['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace'].includes(method)) continue;
    const detail = JSON.parse(JSON.stringify(isObject(op.definition) && isObject(op.definition.operation) ? op.definition.operation : {}));
    const declared = new Set(arr(detail.parameters).map((p) => `${p.in}:${p.name}`));
    detail.parameters = [...arr(detail.parameters), ...v.params.filter((p) => !declared.has(`${p.in}:${p.name}`))].map((p) => ({ ...p, schema: p.schema || { type: p.type || 'string' } }));
    for (const name of [...v.path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1])) if (!detail.parameters.some((p) => p.in === 'path' && p.name === name)) detail.parameters.push({ name, in: 'path', required: true, description: `The ${name}.`, schema: { type: 'string' } });
    for (const p of detail.parameters) if (p.in === 'path') p.required = true;
    detail.summary = v.summary || undefined; detail.description = v.description || undefined;
    if (!detail.operationId || ids.has(detail.operationId)) delete detail.operationId; else ids.add(detail.operationId);
    if (!isObject(detail.responses) || Object.keys(detail.responses).length === 0) detail.responses = { default: { description: 'No response is documented.' } };
    paths[v.path] = { ...(paths[v.path] || {}), [method]: JSON.parse(JSON.stringify(detail)) };
  }
  return { openapi: '3.0.3', info: { title: oneLine(title) || 'API', version: String(version) }, paths };
}
const arr = (v) => (Array.isArray(v) ? v : []);

function validateOpenApi(doc) {
  const problems = [];
  if (!isObject(doc) || !/^3\.\d+\.\d+$/.test(String(doc.openapi))) problems.push('openapi must be a 3.x version.');
  if (!isObject(doc) || !isObject(doc.info) || !doc.info.title || !doc.info.version) problems.push('info needs a title and a version.');
  if (!isObject(doc) || !isObject(doc.paths)) return [...problems, 'paths must be an object.'];
  const ids = new Set();
  for (const [path, item] of Object.entries(doc.paths)) {
    if (!path.startsWith('/')) problems.push(`Path ${path} must start with "/".`);
    for (const [method, op] of Object.entries(item)) {
      const at = `${method.toUpperCase()} ${path}`;
      if (!isObject(op) || !isObject(op.responses) || Object.keys(op.responses).length === 0) { problems.push(`${at} needs at least one response.`); continue; }
      if (op.operationId) { if (ids.has(op.operationId)) problems.push(`${at} repeats operationId ${op.operationId}.`); ids.add(op.operationId); }
      const params = arr(op.parameters);
      for (const name of [...path.matchAll(/\{([^}]+)\}/g)].map((m) => m[1])) if (!params.some((p) => p.in === 'path' && p.name === name && p.required === true)) problems.push(`${at} must declare required path parameter ${name}.`);
      for (const p of params) if (!p.name || !['query', 'header', 'path', 'cookie'].includes(p.in)) problems.push(`${at} has a parameter with an invalid name or location.`);
    }
  }
  return problems;
}

module.exports = { toLlmsTxt, validateLlmsTxt, toToolDefinitions, validateToolDefinitions, toOpenApi, validateOpenApi, WEIGHTS };
