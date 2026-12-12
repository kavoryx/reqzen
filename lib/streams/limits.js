// Limits every stream runs under. The page can ask for less, never for more than the hard maximum.
const DEFAULTS = { maxMessageBytes: 1024 * 1024, previewBytes: 64 * 1024, maxDurationMs: 10 * 60 * 1000, bufferEvents: 10000 };
const HARD = { maxMessageBytes: 16 * 1024 * 1024, previewBytes: 1024 * 1024, maxDurationMs: 60 * 60 * 1000, bufferEvents: 100000 };
const MIN_DURATION_MS = 1000;

const pick = (value, fallback, min, max) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
};

function resolveLimits(input = {}) {
  return {
    maxMessageBytes: pick(input.maxMessageBytes, DEFAULTS.maxMessageBytes, 1024, HARD.maxMessageBytes),
    previewBytes: pick(input.previewBytes, DEFAULTS.previewBytes, 256, HARD.previewBytes),
    maxDurationMs: pick(input.maxDurationMs, DEFAULTS.maxDurationMs, MIN_DURATION_MS, HARD.maxDurationMs),
    bufferEvents: pick(input.bufferEvents, DEFAULTS.bufferEvents, 10, HARD.bufferEvents),
  };
}

/** A message as it is kept in the buffer: long text is cut at previewBytes, and the real size stays. */
function previewOf(buffer, binary, previewBytes) {
  const size = buffer.length;
  const cut = size > previewBytes;
  const slice = cut ? buffer.subarray(0, previewBytes) : buffer;
  return { data: binary ? slice.toString('base64') : slice.toString('utf8'), binary, size, ...(cut ? { truncated: true } : {}) };
}

module.exports = { DEFAULTS, HARD, MIN_DURATION_MS, resolveLimits, previewOf };
