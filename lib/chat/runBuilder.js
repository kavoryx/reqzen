// Turns one chat plan step into the run object that request:run takes (step S38). The same fields the request builder sends, so the
// main process applies the same policy: environment origin, confirmations, plain-HTTP rule, size limits, history masking.
//
//   buildRun({ operation, chatOperation, values, environment, token, useAccessToken, confirmEnvironment, runId }) -> run
//   previewRequest({ chatOperation, step, environment, useAccessToken }) -> { method, url, query, headers, body, bound: [...] }
//
// Path values are percent-encoded; query values are added only when set; body parameters become one JSON object. The token is passed
// through to the run only, never stored here, and the preview always shows it masked.

const MASK = '••••••••';

const coerce = (param, value) => {
  const type = String(param.type || '').toLowerCase();
  if (typeof value !== 'string') return value;
  if (type === 'integer' || type === 'int' || type === 'number' || type === 'float') { const n = Number(value); return Number.isFinite(n) && value.trim() !== '' ? n : value; }
  if (type === 'boolean' || type === 'bool') return value === 'true' ? true : value === 'false' ? false : value;
  return value;
};

function pieces(chatOperation, values) {
  const path = [];
  const query = [];
  const headers = {};
  const body = {};
  for (const param of chatOperation.params || []) {
    if (!(param.name in values)) continue;
    const value = values[param.name];
    if (value === '' || value === undefined || value === null) continue;
    if (param.in === 'path') path.push([param.name, String(value)]);
    else if (param.in === 'query') query.push([param.name, String(value)]);
    else if (param.in === 'header') headers[param.name] = String(value);
    else if (param.in === 'body') body[param.name] = coerce(param, value);
  }
  return { path, query, headers, body };
}

function urlFor(chatOperation, environment, parts) {
  let path = chatOperation.path || '/';
  for (const [name, value] of parts.path) path = path.split(`{${name}}`).join(encodeURIComponent(value));
  const base = String(environment && environment.baseUrl || '').replace(/\/+$/, '');
  const query = new URLSearchParams(parts.query);
  const q = query.toString();
  return `${base}${path.startsWith('/') ? path : `/${path}`}${q ? `?${q}` : ''}`;
}

function buildRun({ operation, chatOperation, values = {}, environment, token = '', useAccessToken = false, confirmEnvironment = '', runId = '' }) {
  const parts = pieces(chatOperation, values);
  const hasBody = Object.keys(parts.body).length > 0;
  const run = {
    method: chatOperation.method,
    url: urlFor(chatOperation, environment, parts),
    headers: { Accept: 'application/json', ...parts.headers },
    environmentId: environment.environmentId,
    environmentName: environment.name,
    operation,
    ...(hasBody ? { body: { mode: 'raw', value: JSON.stringify(parts.body) } } : {}),
    ...(runId ? { runId } : {}),
    confirmEnvironment: confirmEnvironment || undefined,
    acceptIncomplete: chatOperation.schemaComplete === false ? true : undefined,
  };
  if (useAccessToken && token) run.token = token; else run.noAuth = true;
  return run;
}

// What the approval card shows. Values that come from an earlier response are shown as where they come from, not guessed.
function previewRequest({ chatOperation, step, environment, useAccessToken = false }) {
  const values = {};
  const bound = [];
  for (const [name, input] of Object.entries(step.inputs || {})) {
    if (input.source === 'user' || input.source === 'default') values[name] = input.value;
    else if (input.source === 'binding' || input.source === 'proposed') {
      values[name] = `{${name}}`;
      bound.push({ name, expr: input.expr, from: input.from && input.from.stepId, confirmed: input.source === 'binding' && input.confirmed !== false });
    }
  }
  const parts = pieces(chatOperation, values);
  const url = urlFor(chatOperation, environment, parts).replace(/%7B(\w+)%7D/g, '{$1}');
  const headers = { Accept: 'application/json', ...parts.headers };
  if (useAccessToken) headers.Authorization = `Bearer ${MASK}`;
  return { method: chatOperation.method, url, headers, body: Object.keys(parts.body).length ? parts.body : null, bound };
}

module.exports = { buildRun, previewRequest, MASK };
