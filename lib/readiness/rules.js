// Agent-readiness checks (step S46, doc 09). Pure and offline: each check reads one catalog operation and says how well an AI agent
// could use it from its documentation alone. A check returns { score: 0..1 | null, findings: [{ code, message }] }; null means the
// check does not apply (for example, parameter docs for an operation with no parameters), and it then leaves the weighted total alone.
// Nothing here reads the network, the file system or a model.

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const arr = (v) => (Array.isArray(v) ? v : []);
const text = (v) => (typeof v === 'string' ? v.trim() : '');
const words = (s) => text(s).split(/\s+/).filter(Boolean).length;

const WEIGHTS = { description: 25, parameters: 20, examples: 15, errors: 15, safety: 10, naming: 10, auth: 5 };
const LABELS = {
  description: 'Description', parameters: 'Parameter docs', examples: 'Examples', errors: 'Error docs',
  safety: 'Safety and retry hints', naming: 'Naming', auth: 'Auth declared',
};
// Which checks the app can fix with a written suggestion. The others need a person who knows the API.
const FIXABLE = { description: true, parameters: true };

/** One operation as the checks see it. Accepts a stored snapshot operation; GraphQL operations carry `graphql` or protocol. */
function view(op) {
  const o = isObject(op) ? op : {};
  const definition = isObject(o.definition) ? o.definition : {};
  const detail = isObject(definition.operation) ? definition.operation : {};
  const all = [...arr(definition.pathParameters), ...arr(detail.parameters)].filter(isObject);
  const params = all.filter((p, i) => all.findIndex((q) => q.name === p.name && q.in === p.in) === i);
  const graphql = o.protocol === 'graphql' || isObject(o.graphql);
  return {
    id: text(o.revisionId) || text(o.operationId),
    method: text(o.httpMethod || o.method).toUpperCase(),
    path: text(o.pathTemplate || o.path),
    serviceName: text(o.serviceName),
    summary: text(o.summary) || text(detail.summary),
    description: text(o.description) || text(detail.description),
    operationId: text(detail.operationId),
    params,
    body: isObject(detail.requestBody) ? detail.requestBody : null,
    responses: isObject(detail.responses) ? detail.responses : {},
    security: Object.prototype.hasOwnProperty.call(detail, 'security') ? detail.security : undefined,
    graphql,
    hasSchemas: isObject(definition.components) && isObject(definition.components.securitySchemes) && Object.keys(definition.components.securitySchemes).length > 0,
    raw: o,
    detail,
  };
}

const hasExample = (x) => isObject(x) && (x.example !== undefined || (isObject(x.examples) && Object.keys(x.examples).length > 0) || x.default !== undefined
  || (isObject(x.schema) && (x.schema.example !== undefined || x.schema.default !== undefined || (Array.isArray(x.schema.enum) && x.schema.enum.length > 0))));

function jsonMedia(content) {
  if (!isObject(content)) return null;
  const key = Object.keys(content).find((k) => /json/i.test(k)) || Object.keys(content)[0];
  return key ? content[key] : null;
}

function descriptionCheck(v) {
  const findings = [];
  const summaryOk = words(v.summary) >= 3 && v.summary.toLowerCase() !== `${v.method} ${v.path}`.toLowerCase();
  if (!v.summary) findings.push({ code: 'summary-missing', message: 'There is no summary.' });
  else if (!summaryOk) findings.push({ code: 'summary-short', message: 'The summary is too short to say what the operation does.' });
  const len = v.description.length;
  let d = len >= 80 ? 1 : len >= 40 ? 0.75 : len >= 20 ? 0.4 : 0;
  if (len === 0) findings.push({ code: 'description-missing', message: 'There is no description.' });
  else if (len < 80) findings.push({ code: 'description-short', message: 'The description is short; say what it returns and when to use it.' });
  if (len > 0 && v.description === v.summary) {
    d = Math.min(d, 0.5);
    findings.push({ code: 'description-copy', message: 'The description only repeats the summary.' });
  }
  return { score: (summaryOk ? 0.4 : v.summary ? 0.15 : 0) + 0.6 * d, findings };
}

function parameterCheck(v) {
  const items = v.params.map((p) => ({ label: `${p.name} (${p.in || 'query'})`, doc: words(p.description) >= 2, typed: Boolean((isObject(p.schema) && p.schema.type) || p.type) }));
  if (v.body) {
    const media = jsonMedia(v.body.content);
    const schema = media && isObject(media.schema) ? media.schema : {};
    const props = isObject(schema.properties) ? Object.values(schema.properties) : [];
    const documented = text(v.body.description) || (props.length > 0 && props.every((x) => isObject(x) && text(x.description)));
    items.push({ label: 'request body', doc: Boolean(documented), typed: Boolean(media && media.schema) });
  }
  if (items.length === 0) return { score: null, findings: [] };
  const findings = items.filter((i) => !i.doc).map((i) => ({ code: 'parameter-undocumented', message: `${i.label} has no description.` }));
  for (const i of items.filter((x) => !x.typed)) findings.push({ code: 'parameter-untyped', message: `${i.label} has no type.` });
  return { score: items.reduce((sum, i) => sum + 0.7 * (i.doc ? 1 : 0) + 0.3 * (i.typed ? 1 : 0), 0) / items.length, findings };
}

function exampleCheck(v) {
  const items = v.params.map((p) => ({ label: p.name, ok: hasExample(p) }));
  if (v.body) { const media = jsonMedia(v.body.content); items.push({ label: 'request body', ok: hasExample(v.body) || hasExample(media) || hasExample(media && media.schema) }); }
  const success = Object.keys(v.responses).filter((k) => /^2\d\d$/.test(k)).sort()[0];
  const media = success ? jsonMedia(isObject(v.responses[success]) ? v.responses[success].content : null) : null;
  if (media) items.push({ label: `${success} response`, ok: hasExample(media) || hasExample(media.schema) });
  if (items.length === 0) return { score: null, findings: [] };
  return { score: items.filter((i) => i.ok).length / items.length, findings: items.filter((i) => !i.ok).map((i) => ({ code: 'example-missing', message: `${i.label} has no example value.` })) };
}

function errorCheck(v) {
  const failures = Object.entries(v.responses).filter(([k]) => /^[45]\d\d$/.test(k) || k === 'default');
  if (failures.length === 0) return { score: 0, findings: [{ code: 'errors-missing', message: 'No error responses are documented (for example 400, 404 or 500).' }] };
  const good = failures.filter(([, r]) => isObject(r) && words(r.description) >= 2);
  const findings = failures.length - good.length > 0 ? [{ code: 'error-undescribed', message: 'Some error responses have no description.' }] : [];
  const count = Math.min(good.length + 0.5 * (failures.length - good.length), 2);
  return { score: count >= 2 ? 1 : count >= 1 ? 0.7 : 0.35, findings };
}

const HINT = /\b(idempotent|safe to retry|safe to repeat|read[- ]only|no side effects?|does not (?:change|modify)|permanent(?:ly)?|irreversible|cannot be undone|soft[- ]delete)\b/i;
function safetyCheck(v) {
  const explicit = HINT.test(`${v.summary} ${v.description}`) || v.detail['x-idempotent'] !== undefined || v.detail['x-safe'] !== undefined
    || v.params.some((p) => /^idempotency-key$/i.test(text(p.name)));
  if (explicit) return { score: 1, findings: [] };
  if (['GET', 'HEAD', 'OPTIONS'].includes(v.method)) return { score: 1, findings: [] };
  if (v.method === 'PUT') return { score: 0.9, findings: [] };
  if (v.method === 'DELETE') return { score: 0.6, findings: [{ code: 'delete-effect', message: 'Say whether the delete is permanent and whether repeating it is safe.' }] };
  return { score: 0.3, findings: [{ code: 'retry-hint', message: `Say whether a repeated ${v.method || 'write'} is safe (idempotency) and what it changes.` }] };
}

const STYLES = { kebab: /^[a-z0-9]+(?:-[a-z0-9]+)+$/, snake: /^[a-z0-9]+(?:_[a-z0-9]+)+$/, camel: /^[a-z][a-z0-9]*(?:[A-Z][a-z0-9]*)+$/, plain: /^[a-z0-9]+$/ };
const VERB_FIRST = /^(get|set|create|delete|update|list|fetch|add|remove|find|post|put)(?=[A-Z_-]|$)/;
function styleOf(segment) { return Object.keys(STYLES).find((k) => STYLES[k].test(segment)) || 'other'; }
const staticSegments = (path) => path.split('/').filter((s) => s && !/^\{.*\}$/.test(s) && !/^v\d+$/i.test(s));

function namingCheck(v, context) {
  if (v.graphql) return { score: null, findings: [] };
  const findings = [];
  let score = 0;
  if (v.operationId) { score += 0.3; if (/^[A-Za-z][A-Za-z0-9_]*$/.test(v.operationId)) score += 0.2; else findings.push({ code: 'operation-id-chars', message: 'The operation id has spaces or symbols.' }); }
  else findings.push({ code: 'operation-id-missing', message: 'There is no operation id.' });
  const segs = staticSegments(v.path);
  const styles = segs.map(styleOf).filter((s) => s !== 'plain');
  const dominant = context && context.style ? context.style : '';
  if (styles.every((s) => s === 'other')) { if (segs.length) findings.push({ code: 'path-style', message: 'A path segment is not lowercase.' }); } else score += 0.15;
  if (!dominant || styles.every((s) => s === dominant || s === 'plain')) score += 0.15; else findings.push({ code: 'path-inconsistent', message: `Path segments use a different style from the rest of the service (${dominant}).` });
  if (segs.some((s) => VERB_FIRST.test(s))) findings.push({ code: 'path-verb', message: 'A path segment starts with a verb; the HTTP method already says the action.' }); else score += 0.2;
  return { score: Math.min(1, score), findings };
}

function authCheck(v, context) {
  if (v.graphql) return { score: null, findings: [] };
  if (v.security !== undefined) return { score: 1, findings: [] };
  if (v.hasSchemas || (context && context.serviceDeclaresAuth)) return { score: 0.7, findings: [{ code: 'auth-inherited', message: 'The operation does not say whether it needs authentication (or none).' }] };
  return { score: 0, findings: [{ code: 'auth-missing', message: 'No authentication is declared for this operation or service.' }] };
}

const CHECKS = { description: descriptionCheck, parameters: parameterCheck, examples: exampleCheck, errors: errorCheck, safety: safetyCheck, naming: namingCheck, auth: authCheck };
/** GraphQL operations have no HTTP error responses, examples block or path, so those checks leave them alone. */
const NOT_FOR_GRAPHQL = new Set(['examples', 'errors', 'safety']);

module.exports = { WEIGHTS, LABELS, FIXABLE, CHECKS, NOT_FOR_GRAPHQL, view, styleOf, staticSegments };
