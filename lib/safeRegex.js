// Checks for user-supplied regular expressions (SEC-A01). A heuristic is not proof: the probe run (bounded by a time cap)
// and the scan worker's wall-clock budget are the real safety net.

const vm = require('vm');

const MAX_LENGTH = 200;
const PROBE_CAP_MS = 20;
const PROBES = [
  'a'.repeat(40) + '!',
  '/a'.repeat(30) + '!',
  '0'.repeat(40) + '!',
  ' '.repeat(40) + '!',
  'ab'.repeat(25) + '!',
  'x'.repeat(1000),
];

const unboundedQuantifierAt = (src, i) => {
  const c = src[i];
  if (c === '*' || c === '+') return true;
  if (c === '{') { const m = /^\{\d+,\}/.exec(src.slice(i)); return Boolean(m); }
  return false;
};

/** Static checks. Returns a reason string, or '' when nothing suspicious was found. */
function staticReason(src) {
  if (/\\[1-9]|\\k</.test(src)) return 'Back-references are not allowed.';
  const stack = [];
  let inClass = false;
  for (let i = 0; i < src.length; i += 1) {
    const c = src[i];
    if (c === '\\') { i += 1; continue; }
    if (inClass) { if (c === ']') inClass = false; continue; }
    if (c === '[') { inClass = true; continue; }
    if (c === '(') { stack.push({ hasUnbounded: false, alts: [], current: '' }); continue; }
    if (stack.length) {
      const top = stack[stack.length - 1];
      if (c === '|') { top.alts.push(top.current); top.current = ''; continue; }
      if (c !== ')') top.current += c;
      if (unboundedQuantifierAt(src, i)) top.hasUnbounded = true;
    }
    if (c === ')') {
      const group = stack.pop();
      if (!group) continue;
      group.alts.push(group.current);
      const next = src[i + 1] === undefined ? '' : src.slice(i + 1);
      const boundedRepeat = /^\{(\d+)(?:,(\d+))?\}/.exec(next);
      const repeated = unboundedQuantifierAt(src, i + 1) || Boolean(boundedRepeat && Number(boundedRepeat[2] || boundedRepeat[1]) > 10);
      if (repeated && group.hasUnbounded) return 'Nested repetition such as (a+)+ can freeze the app.';
      if (repeated && group.alts.length > 1) {
        const alts = group.alts.map((a) => a.replace(/^\?[:=!]|^\?<[=!]/, ''));
        for (let a = 0; a < alts.length; a += 1) {
          for (let b = a + 1; b < alts.length; b += 1) {
            if (alts[a] === alts[b] || (alts[a] && alts[b] && (alts[a].startsWith(alts[b]) || alts[b].startsWith(alts[a])))) {
              return 'Overlapping alternatives inside a repeated group, such as (a|a)*, can freeze the app.';
            }
          }
        }
      }
      if (stack.length && group.hasUnbounded) stack[stack.length - 1].hasUnbounded = true;
    }
  }
  return '';
}

/** Runs the expression against adversarial strings, each limited to PROBE_CAP_MS. */
function probe(regex) {
  for (const text of PROBES) {
    try {
      vm.runInNewContext('re.lastIndex = 0; re.test(s)', { re: regex, s: text }, { timeout: PROBE_CAP_MS });
    } catch (error) {
      if (error && (error.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT' || /timed out/i.test(String(error.message)))) return 'The expression is too slow on some inputs.';
    }
  }
  return '';
}

// A pattern that passed once is not probed again: its text and flags decide the result, so repeating the probe can only add a chance of a
// false alarm when the computer is busy (the probe is limited by time). Failures are never remembered.
const PASSED = new Set();
const MAX_PASSED = 5000;

/** @returns {{ok: boolean, reason: string}} */
function checkRegex(source, flags = '') {
  const src = String(source == null ? '' : source);
  if (src.length > MAX_LENGTH) return { ok: false, reason: `Patterns are limited to ${MAX_LENGTH} characters.` };
  const cleanFlags = String(flags).replace(/[gy]/g, '');
  const key = `${cleanFlags}/${src}`;
  if (PASSED.has(key)) return { ok: true, reason: '' };
  let regex;
  try { regex = new RegExp(src, cleanFlags); } catch { return { ok: false, reason: 'Not a valid regular expression.' }; }
  // A slow answer is confirmed once before it counts: a runaway pattern is slow every time, a busy computer is slow once.
  const reason = staticReason(src) || probe(regex) && probe(regex);
  if (reason) return { ok: false, reason };
  if (PASSED.size >= MAX_PASSED) PASSED.clear();
  PASSED.add(key);
  return { ok: true, reason: '' };
}

module.exports = { checkRegex, staticReason, MAX_LENGTH, PROBE_CAP_MS };
