'use strict';

// Timeout and retry policy for one request. A request is retried only when it is safe: the method repeats harmlessly (GET, HEAD, OPTIONS,
// PUT, DELETE) unless the person opts in for the rest, the failure looks temporary, and the number of tries is small. Every retry is
// listed in the result so nothing happens quietly.

const IDEMPOTENT = new Set(['GET', 'HEAD', 'OPTIONS', 'PUT', 'DELETE']);
const RETRY_STATUS = new Set([408, 429, 502, 503, 504]);
const TRANSIENT_CODES = new Set(['ECONNRESET', 'ETIMEDOUT', 'ESOCKETTIMEDOUT', 'EPIPE', 'ECONNREFUSED', 'EAI_AGAIN']);
const MAX_RETRIES = 3;
const DEFAULT_TIMEOUT_MS = 30000;
const MIN_TIMEOUT_MS = 1000;
const MAX_TIMEOUT_MS = 120000;
const BACKOFF_BASE_MS = 500;
const BACKOFF_CAP_MS = 5000;

/** The policy to use, from whatever the window sent. Anything missing or out of range falls back to the safe value. */
function readPolicy(input) {
  const timeout = Number(input && input.timeoutMs);
  const retries = Number(input && input.retries);
  return {
    timeoutMs: Number.isFinite(timeout) ? Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(timeout))) : DEFAULT_TIMEOUT_MS,
    retries: Number.isInteger(retries) ? Math.min(MAX_RETRIES, Math.max(0, retries)) : 0,
    retryNonIdempotent: Boolean(input && input.retryNonIdempotent === true),
  };
}

function isIdempotent(method) { return IDEMPOTENT.has(String(method || '').toUpperCase()); }

/** How long to wait before try number `attempt` (1 is the first retry). A Retry-After header is honoured up to the cap. */
function delayFor(attempt, retryAfter) {
  const exponential = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * 2 ** (attempt - 1));
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(BACKOFF_CAP_MS, Math.max(exponential, Math.round(seconds * 1000)));
  return exponential;
}

/** Why this outcome should be tried again, or '' when it should not. */
function retryReason({ error, response }) {
  if (error) {
    if (error.cancelled) return '';
    const code = typeof error.code === 'string' ? error.code : '';
    return TRANSIENT_CODES.has(code) ? `network error ${code}` : '';
  }
  return response && RETRY_STATUS.has(response.status) ? `status ${response.status}` : '';
}

const defaultSleep = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  if (signal) {
    const stop = () => { clearTimeout(timer); reject(Object.assign(new Error('The request was cancelled.'), { cancelled: true })); };
    if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
  }
});

/**
 * Calls `sendOnce(timeoutMs)` and tries again when the policy allows.
 * Returns { response, retries } or throws the last error with `retries` attached.
 */
async function sendWithRetry(sendOnce, { method, policy, signal, sleep = defaultSleep } = {}) {
  const rules = readPolicy(policy);
  const allowed = rules.retries > 0 && (isIdempotent(method) || rules.retryNonIdempotent);
  const retries = [];
  for (let attempt = 0; ; attempt += 1) {
    let response = null;
    let failure = null;
    try { response = await sendOnce(rules.timeoutMs); } catch (error) { failure = error; }
    const reason = allowed && attempt < rules.retries ? retryReason({ error: failure, response }) : '';
    if (!reason) {
      if (failure) { failure.retries = retries; throw failure; }
      return { response, retries };
    }
    const waitedMs = delayFor(attempt + 1, response && response.headers ? response.headers['retry-after'] || response.headers['Retry-After'] : undefined);
    retries.push({ attempt: attempt + 1, reason, waitedMs });
    try { await sleep(waitedMs, signal); } catch (error) { error.retries = retries; throw error; }
  }
}

module.exports = { readPolicy, isIdempotent, delayFor, retryReason, sendWithRetry, DEFAULT_TIMEOUT_MS, MAX_RETRIES };
