// Trailing-slash fallback. Some servers only answer /graphql/, others only /graphql, and a wrong guess comes back as 404.
// The request is sent as the user wrote it; only when the server says 404 is the same path tried once with the slash
// added or removed. A 404 means the server did not handle the request, so trying the other form cannot repeat an action.
// Every other outcome (success, 401, 500, network error) is returned untouched, and when both forms are 404 the
// answer for the address the user typed is returned. A form that worked is remembered for the session.

const remembered = new Map();

function parse(url) {
  try { return new URL(url); } catch { return null; }
}

function keyOf(parsed) {
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

// The same address with a trailing slash added or removed; null when there is no other form to try.
function alternateUrl(url) {
  const parsed = parse(url);
  if (!parsed || !/^https?:$/.test(parsed.protocol) || parsed.pathname === '/' || parsed.pathname === '') return null;
  const path = parsed.pathname;
  const other = path.endsWith('/') ? path.replace(/\/+$/, '') : `${path}/`;
  if (!other || other === path) return null;
  parsed.pathname = other;
  return parsed.toString();
}

function pathOf(url) {
  const parsed = parse(url);
  return parsed ? parsed.pathname : url;
}

function annotate(response, requested, used) {
  const note = `The server answered 404 for ${pathOf(requested)}, so Reqzen used ${pathOf(used)}.`;
  return { ...response, resolvedUrl: used, warnings: [...(response.warnings || []), note] };
}

// sendTo(url) -> Promise<response>. Returns the response of whichever form answered, or the first 404.
async function withSlashFallback(url, sendTo, { signal } = {}) {
  const alternate = alternateUrl(url);
  if (!alternate) return sendTo(url);
  const key = keyOf(parse(url));
  const preferred = remembered.get(key);
  const [first, second] = preferred === alternate ? [alternate, url] : [url, alternate];
  const firstResponse = await sendTo(first);
  if (!firstResponse || firstResponse.status !== 404) return first === url ? firstResponse : annotate(firstResponse, url, first);
  let secondResponse;
  try {
    secondResponse = await sendTo(second);
  } catch (error) {
    if (signal && signal.aborted) throw error;
    return firstResponse;
  }
  if (secondResponse && secondResponse.status !== 404) {
    remembered.set(key, second);
    return second === url ? secondResponse : annotate(secondResponse, url, second);
  }
  remembered.delete(key);
  return first === url ? firstResponse : secondResponse;
}

function forget() { remembered.clear(); }

module.exports = { alternateUrl, withSlashFallback, forget };
