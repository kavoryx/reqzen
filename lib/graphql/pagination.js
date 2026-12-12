// Paging for GraphQL results (step S30). Pure functions plus one loop that takes the network call as a parameter.
//
// The page "descriptor" is sent by the UI (it detects the paging style from the scanned schema) and checked here:
//   { kind: 'page',   rootField, pageArg, sizeArg?, contentField, defaults?: { page?, size? } }
//   { kind: 'cursor', rootField, firstArg?, afterArg, itemsField: 'edges' | 'nodes' }
// "Fetch all" is capped at 20 pages and 8 MB so a runaway server cannot fill memory or run forever.

const MAX_PAGES = 20;
const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
const NAME = /^[_A-Za-z][_0-9A-Za-z]*$/;

function validateDescriptor(input) {
  if (!input || typeof input !== 'object') return null;
  const name = (value) => (typeof value === 'string' && NAME.test(value) && value.length <= 100 ? value : null);
  const rootField = name(input.rootField);
  if (!rootField) return null;
  if (input.kind === 'page') {
    const pageArg = name(input.pageArg);
    const contentField = name(input.contentField);
    if (!pageArg || !contentField) return null;
    const defaults = input.defaults && typeof input.defaults === 'object' ? input.defaults : {};
    const whole = (v, fallback) => (Number.isInteger(v) && v >= 0 && v < 1e9 ? v : fallback);
    return { kind: 'page', rootField, pageArg, sizeArg: name(input.sizeArg) || null, contentField, defaults: { page: whole(defaults.page, 0), size: whole(defaults.size, null) } };
  }
  if (input.kind === 'cursor') {
    const afterArg = name(input.afterArg);
    if (!afterArg || !['edges', 'nodes'].includes(input.itemsField)) return null;
    return { kind: 'cursor', rootField, afterArg, firstArg: name(input.firstArg) || null, itemsField: input.itemsField };
  }
  return null;
}

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * What to send after this page. Returns { done: true, reason } or { done: false, variables }.
 * `variables` is the object that was just sent; `body` is the parsed JSON response of that page.
 */
function nextVariables(descriptor, variables, body) {
  const root = isObject(body) && isObject(body.data) ? body.data[descriptor.rootField] : null;
  if (!isObject(root)) return { done: true, reason: 'no-data' };
  const sent = isObject(variables) ? variables : {};
  if (descriptor.kind === 'page') {
    const content = root[descriptor.contentField];
    if (!Array.isArray(content)) return { done: true, reason: 'no-data' };
    const page = Number.isInteger(sent[descriptor.pageArg]) ? sent[descriptor.pageArg] : descriptor.defaults.page;
    const size = descriptor.sizeArg && Number.isInteger(sent[descriptor.sizeArg]) ? sent[descriptor.sizeArg] : descriptor.defaults.size;
    if (content.length === 0) return { done: true, reason: 'done' };
    if (Number.isInteger(root.totalPages)) {
      if (page + 1 >= root.totalPages) return { done: true, reason: 'done' };
    } else if (Number.isInteger(size) && size > 0 && content.length < size) {
      return { done: true, reason: 'done' };
    } else if (!Number.isInteger(size) || size <= 0) {
      return { done: true, reason: 'no-page-info' }; // cannot tell whether another page exists
    }
    return { done: false, variables: { ...sent, [descriptor.pageArg]: page + 1 } };
  }
  const info = root.pageInfo;
  if (!isObject(info) || typeof info.hasNextPage !== 'boolean') return { done: true, reason: 'no-page-info' };
  if (!info.hasNextPage) return { done: true, reason: 'done' };
  if (typeof info.endCursor !== 'string' || info.endCursor === '') return { done: true, reason: 'no-page-info' };
  if (sent[descriptor.afterArg] === info.endCursor) return { done: true, reason: 'stuck' };
  return { done: false, variables: { ...sent, [descriptor.afterArg]: info.endCursor } };
}

/** Stitches parsed page bodies into one body: items are concatenated, totals and pageInfo come from the last page, errors are joined. */
function mergeBodies(descriptor, bodies) {
  const first = bodies[0];
  const last = bodies[bodies.length - 1];
  const field = descriptor.kind === 'page' ? descriptor.contentField : descriptor.itemsField;
  const items = [];
  const errors = [];
  for (const body of bodies) {
    const root = isObject(body) && isObject(body.data) ? body.data[descriptor.rootField] : null;
    if (isObject(root) && Array.isArray(root[field])) items.push(...root[field]);
    if (isObject(body) && Array.isArray(body.errors)) errors.push(...body.errors);
  }
  const lastRoot = isObject(last.data) && isObject(last.data[descriptor.rootField]) ? last.data[descriptor.rootField] : {};
  const merged = { ...first, data: { ...(isObject(first.data) ? first.data : {}), [descriptor.rootField]: { ...lastRoot, [field]: items } } };
  if (errors.length) merged.errors = errors; else delete merged.errors;
  return merged;
}

function parseBody(text) {
  if (isObject(text)) return text;
  if (typeof text !== 'string') return null;
  try { const v = JSON.parse(text); return isObject(v) ? v : null; } catch { return null; }
}

/**
 * Fetches pages until the server says there are no more, the cap is reached, or the user cancels.
 *   firstResponse  the response to the request that was already sent: { status, headers, body }
 *   payload        the JSON that was sent: { query, variables, operationName }
 *   sendPage(text) sends one more page with this JSON text and resolves with { status, headers, body }; may throw
 * Returns { response, pages, stoppedBecause } where response has the merged body string and the last page's status and headers.
 * stoppedBecause: 'done' | 'cap' | 'cancelled' | 'error' | 'size' | 'no-page-info' | 'no-data' | 'stuck'
 */
async function collectPages({ descriptor, firstResponse, payload, sendPage, isCancelled = () => false, maxPages = MAX_PAGES }) {
  const limit = Math.max(1, Math.min(MAX_PAGES, Number.isInteger(maxPages) ? maxPages : MAX_PAGES));
  const responses = [firstResponse];
  const bodies = [];
  let variables = parseBody(payload && payload.variables) || (isObject(payload && payload.variables) ? payload.variables : {});
  let total = Buffer.byteLength(typeof firstResponse.body === 'string' ? firstResponse.body : '', 'utf8');
  let stoppedBecause = 'done';
  let current = firstResponse;
  for (;;) {
    const body = parseBody(current.body);
    const failed = !(current.status >= 200 && current.status < 300) || !body || (Array.isArray(body.errors) && body.errors.length > 0 && !(isObject(body.data) && body.data[descriptor.rootField]));
    if (failed) { stoppedBecause = 'error'; if (body) bodies.push(body); break; }
    bodies.push(body);
    const next = nextVariables(descriptor, variables, body);
    if (next.done) { stoppedBecause = next.reason; break; }
    if (responses.length >= limit) { stoppedBecause = 'cap'; break; }
    if (isCancelled()) { stoppedBecause = 'cancelled'; break; }
    if (total > MAX_TOTAL_BYTES) { stoppedBecause = 'size'; break; }
    variables = next.variables;
    try {
      current = await sendPage(JSON.stringify({ ...payload, variables }));
    } catch (error) {
      if (isCancelled()) { stoppedBecause = 'cancelled'; break; }
      stoppedBecause = 'error';
      const wrapped = Object.assign(new Error(error && error.message ? error.message : 'A page request failed.'), { pagesFetched: responses.length });
      wrapped.partial = { response: finish(descriptor, responses, bodies), pages: responses.length, stoppedBecause };
      throw wrapped;
    }
    responses.push(current);
    total += Buffer.byteLength(typeof current.body === 'string' ? current.body : '', 'utf8');
  }
  return { response: finish(descriptor, responses, bodies), pages: responses.length, stoppedBecause };
}

function finish(descriptor, responses, bodies) {
  const last = responses[responses.length - 1];
  if (responses.length === 1 || bodies.length === 0) return last;
  return { ...last, body: JSON.stringify(mergeBodies(descriptor, bodies)) };
}

module.exports = { MAX_PAGES, MAX_TOTAL_BYTES, validateDescriptor, nextVariables, mergeBodies, collectPages };
