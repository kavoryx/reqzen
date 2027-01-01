'use strict';
// The shared core of sending one request (step S44). The desktop app (lib/ipc/requests.js) and the command line (cli/) both use it, so
// there is exactly one place that serialises the body, applies the run policy, builds the headers, sends, scrubs the token and words
// the 415 hint. What differs is only what surrounds it: the app adds history, response variables and paging; the CLI adds reports.
//
//   prepareRun(run, { view, confirmRequired, resolveFile }) -> { ok, problems, production, serialized, effectiveHeaders, preparedRun, bodyPreview, bodyMetadata }
//   createSender(run, prepared, { environment, networkExtras, signal }) -> (bodyText) => Promise<response>
//   finishResponse(res, run, { operation, effectiveHeaders, production, started }) -> result
//
// `view` is { environments } (what the run policy checks the environment against). No Electron and no file system here.
const requestBody = require('./requestBody');
const { checkRun, scrubToken } = require('./runPolicy');

async function prepareRun(run, { view, confirmRequired = true, resolveFile } = {}) {
  const operation = run && run.operation ? run.operation : null;
  let effectiveHeaders = (run && run.headers) || {};
  let bodyPreview = typeof (run && run.body) === 'string' ? run.body : '';
  let bodyMetadata = { mode: 'none', size: 0 };
  let serialized;
  try {
    serialized = await requestBody.serializeRequestBody(run && run.body, { headers: run && run.headers, operation, resolveFile });
  } catch (error) {
    return { ok: false, problems: [error instanceof Error ? error.message : 'The request body is not valid.'], production: false, serialized: null, effectiveHeaders, preparedRun: null, bodyPreview, bodyMetadata };
  }
  effectiveHeaders = { ...(run && run.headers) };
  const contentTypeName = Object.keys(effectiveHeaders).find((name) => name.toLowerCase() === 'content-type');
  if (serialized.metadata.boundary && contentTypeName) effectiveHeaders[contentTypeName] = serialized.contentType;
  else if (serialized.contentType && !contentTypeName) effectiveHeaders['Content-Type'] = serialized.contentType;
  bodyPreview = serialized.preview;
  bodyMetadata = serialized.metadata;
  const preparedRun = { ...run, body: serialized.body, bodySize: serialized.metadata.size, headers: effectiveHeaders };
  const { problems, production } = checkRun(view, { ...preparedRun, confirmRequired }, operation);
  return { ok: problems.length === 0, problems, production, serialized, effectiveHeaders, preparedRun, bodyPreview, bodyMetadata };
}

const largeResponse = require('./largeResponse');

// `transport` is { send, requestHeaders } from lib/httpRun. The caller passes it so tests (and the app) choose what actually sends.
function createSender(run, prepared, { environment, networkExtras = {}, signal, transport, timeoutMs, cookie, signing, slashFallback = false } = {}) {
  const { send, requestHeaders } = transport || require('./httpRun');
  // The environment's cookies are added here, after the header policy has run, because users may not set Cookie themselves.
  const sentHeaders = { ...requestHeaders(prepared.effectiveHeaders, run.token, run.noAuth), ...(cookie ? { Cookie: cookie } : {}) };
  const policy = environment ? { origin: environment.baseUrl, allowPrivate: true, allowInvalidCertificate: environment.allowInvalidCertificate === true, ...networkExtras } : null;
  const sendOne = (request) => send({ method: request.method, url: request.url, headers: request.headers, body: request.body, policy, signal, ...(timeoutMs ? { timeoutMs } : {}) });
  // One sender per address, so signatures and digests are computed for the address that is actually sent.
  const senderFor = (url) => {
    if (!signing) return (text) => sendOne({ method: run.method, url, headers: sentHeaders, body: text });
    // Request authentication (S66) is added to the final request, here, after every policy check, so a request cannot set it by itself.
    const requestAuth = require('./auth');
    return async (text) => {
      const request = { method: run.method, url, headers: sentHeaders, body: text };
      if (signing.type !== 'digest') return sendOne({ ...request, ...requestAuth.apply(signing, request) });
      // Digest: ask once without credentials, answer the server's challenge, and send again.
      const first = await sendOne(request);
      if (first.status !== 401) return first;
      const challenge = requestAuth.parseChallenge(first.headers && first.headers['www-authenticate']);
      if (!challenge) return first;
      const header = requestAuth.digestHeader({ challenge, username: signing.username, password: signing.password || '', method: run.method, url });
      return sendOne({ ...request, headers: { ...request.headers, Authorization: header } });
    };
  };
  if (!slashFallback) return senderFor(run.url);
  const { withSlashFallback } = require('./slashFallback');
  return (text) => withSlashFallback(run.url, (url) => senderFor(url)(text), { signal });
}

function finishResponse(res, run, { operation, effectiveHeaders, production, started }) {
  const headers = Object.fromEntries(Object.entries(res.headers).map(([k, v]) => [k, scrubToken(v, run.token)]));
  const result = {
    ok: true,
    production,
    status: res.status,
    durationMs: Date.now() - started,
    headers,
    body: scrubToken(res.body, run.token),
    ...(res.large ? { large: { id: largeResponse.register(res.large.file), totalBytes: res.large.totalBytes, previewBytes: res.large.previewBytes, tail: scrubToken(res.large.tail, run.token) } } : {}),
    ...(res.warnings ? { warnings: res.warnings } : {}),
    ...(res.via ? { via: res.via } : {}),
    ...(res.resolvedUrl ? { resolvedUrl: res.resolvedUrl } : {}),
  };
  if (res.status === 415) {
    const accepted = requestBody.requestBodyContentTypes(operation);
    const sentType = effectiveHeaders['Content-Type']
      || Object.entries(effectiveHeaders).find(([name]) => name.toLowerCase() === 'content-type')?.[1]
      || '(not provided)';
    result.problems = [
      `The server rejected the request media type. Reqzen sent ${sentType}${accepted.length ? `, but the operation declares ${accepted.join(', ')}` : ''}. Edit the body type or explicit Content-Type and retry.`,
    ];
  }
  return result;
}

module.exports = { prepareRun, createSender, finishResponse };
