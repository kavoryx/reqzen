// One truthful label for the outcome of a request, whatever the protocol.
// A GraphQL server answers HTTP 200 even when the operation failed, so the status code alone cannot decide.

const aiRedaction = require('./aiRedaction');

const CLASSES = ['success', 'partial', 'failed', 'policy-blocked', 'network-error'];
const MAX_REASONS = 3;
const MAX_REASON_LENGTH = 200;

const clean = (value) => {
  const text = aiRedaction.redact(String(value == null ? '' : value)).replace(/\s+/g, ' ').trim();
  return text.length > MAX_REASON_LENGTH ? `${text.slice(0, MAX_REASON_LENGTH - 1)}…` : text;
};

function parseBody(body) {
  if (body && typeof body === 'object') return body;
  if (typeof body !== 'string') return null;
  const text = body.trim();
  if (!text.startsWith('{')) return null;
  try { return JSON.parse(text); } catch { return null; }
}

function graphqlErrors(parsed) {
  if (!parsed || !Array.isArray(parsed.errors) || parsed.errors.length === 0) return [];
  return parsed.errors.slice(0, MAX_REASONS).map((e) => clean(e && typeof e === 'object' ? e.message || 'Unknown error' : e));
}

const hasData = (parsed) => {
  if (!parsed || parsed.data == null) return false;
  if (typeof parsed.data !== 'object') return true;
  return Object.values(parsed.data).some((v) => v != null) || Array.isArray(parsed.data);
};

/**
 * @param {{protocol?: string, status?: number|null, headers?: object, body?: any, error?: {kind?: string, message?: string}|string|null}} input
 * @returns {{class: 'success'|'partial'|'failed'|'policy-blocked'|'network-error', reasons: string[]}}
 */
function classifyResult(input = {}) {
  const { protocol = 'rest', status, body, error } = input;
  if (error) {
    const kind = typeof error === 'object' ? error.kind : '';
    const message = clean(typeof error === 'object' ? error.message : error);
    if (kind === 'policy' || kind === 'validation') return { class: 'policy-blocked', reasons: [message || 'The request was blocked before it was sent.'] };
    return { class: 'network-error', reasons: [message || 'The request could not be completed.'] };
  }
  if (typeof status !== 'number' || !Number.isFinite(status)) return { class: 'network-error', reasons: ['No response was received.'] };

  if (status >= 400) {
    const reasons = [`HTTP ${status}`];
    if (protocol === 'graphql') reasons.push(...graphqlErrors(parseBody(body)));
    return { class: 'failed', reasons };
  }
  if (protocol === 'graphql' && status >= 200 && status < 300) {
    const parsed = parseBody(body);
    const errors = graphqlErrors(parsed);
    if (errors.length > 0) return hasData(parsed) ? { class: 'partial', reasons: errors } : { class: 'failed', reasons: errors };
    if (!parsed) return { class: 'failed', reasons: ['The response is not a GraphQL JSON object.'] };
    if (!hasData(parsed)) return { class: 'failed', reasons: ['The response has no data.'] };
    return { class: 'success', reasons: [] };
  }
  if (status >= 300) return { class: 'success', reasons: [`HTTP ${status} (redirects are not followed)`] };
  return { class: 'success', reasons: [] };
}

module.exports = { classifyResult, CLASSES };
