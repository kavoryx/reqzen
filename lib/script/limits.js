'use strict';

// Limits for one script run. A person can lower them in Settings but never raise them past the ceilings.
const DEFAULTS = Object.freeze({
  cpuMs: 1000,        // time spent running script code (the script cannot wait, so this is nearly all of it)
  heapMb: 32,         // memory for the script's worker
  wallMs: 8000,       // everything, including waiting for send() answers
  maxSourceChars: 20000,
  maxInputChars: 2 * 1024 * 1024,
  maxOutputChars: 256 * 1024,
  maxSendCalls: 5,
  maxLogLines: 50,
  maxAssertions: 100,
});

const CEILING = Object.freeze({ cpuMs: 5000, heapMb: 128, wallMs: 30000, maxSendCalls: 20 });

function clamp(value, fallback, ceiling) {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(Math.floor(n), ceiling);
}

/** The limits to use, from optional settings. Anything missing or out of range falls back to the default. */
function readLimits(settings = {}) {
  return {
    ...DEFAULTS,
    cpuMs: clamp(settings.cpuMs, DEFAULTS.cpuMs, CEILING.cpuMs),
    heapMb: clamp(settings.heapMb, DEFAULTS.heapMb, CEILING.heapMb),
    wallMs: clamp(settings.wallMs, DEFAULTS.wallMs, CEILING.wallMs),
    maxSendCalls: clamp(settings.maxSendCalls, DEFAULTS.maxSendCalls, CEILING.maxSendCalls),
  };
}

module.exports = { DEFAULTS, CEILING, readLimits };
