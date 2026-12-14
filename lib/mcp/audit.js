'use strict';
// Append-only audit log with a hash chain (step S43, SEC-N14). One JSON object per line. Each entry holds the hash of the one before it,
// so an edited, removed or reordered line breaks the chain from that point on. Entries are redacted before they are written and hold no
// tokens, headers or response bodies: what was asked, by which profile, and what the gateway decided.
// `verify()` walks the file and reports the first broken link; a gap in time is only a warning (the app may simply have been closed).
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { redactForModel } = require('../redaction');
const { canonicalize } = require('../chat/digest');

const GENESIS = '0'.repeat(64);
const GAP_WARNING_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRY_CHARS = 4000;
const MAX_READ = 5000;

const hashOf = (entry) => crypto.createHash('sha256').update(canonicalize(entry), 'utf8').digest('hex');

function createAudit({ file, now = () => Date.now() }) {
  const target = () => (typeof file === 'function' ? file() : file);
  const lines = () => {
    const p = target();
    if (!p) return [];
    try { return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean); } catch { return []; }
  };
  const parse = (line) => { try { const v = JSON.parse(line); return v && typeof v === 'object' ? v : null; } catch { return null; } };
  const lastHash = () => {
    const all = lines();
    for (let i = all.length - 1; i >= 0; i -= 1) { const e = parse(all[i]); if (e && typeof e.hash === 'string') return { hash: e.hash, seq: Number(e.seq) || 0 }; }
    return { hash: GENESIS, seq: 0 };
  };

  return {
    /** Adds one entry. Never throws: a failure to write is returned so the caller can refuse the action instead of acting unlogged. */
    append(event) {
      const p = target();
      if (!p) return { ok: false, problem: 'The audit log has no place to be written.' };
      try {
        const safe = redactForModel(event && typeof event === 'object' ? event : {});
        const last = lastHash();
        const body = { seq: last.seq + 1, at: now(), prev: last.hash, ...safe };
        let line = JSON.stringify({ ...body, hash: hashOf(body) });
        if (line.length > MAX_ENTRY_CHARS) { const trimmed = { seq: body.seq, at: body.at, prev: body.prev, type: String(safe.type || 'event'), note: 'Entry shortened.' }; line = JSON.stringify({ ...trimmed, hash: hashOf(trimmed) }); }
        fs.mkdirSync(path.dirname(p), { recursive: true });
        fs.appendFileSync(p, `${line}\n`, { encoding: 'utf8', mode: 0o600 });
        return { ok: true };
      } catch (error) { return { ok: false, problem: error instanceof Error ? error.message : 'The audit log could not be written.' }; }
    },
    /** { ok, entries, brokenAt?, reason?, warnings[] }. brokenAt is the 1-based line number of the first bad link. */
    verify() {
      const all = lines();
      const warnings = [];
      let prev = GENESIS;
      let seq = 0;
      let lastAt = 0;
      for (let i = 0; i < all.length; i += 1) {
        const entry = parse(all[i]);
        const fail = (reason) => ({ ok: false, entries: all.length, brokenAt: i + 1, reason, warnings });
        if (!entry || typeof entry.hash !== 'string') return fail('This line is not a valid entry.');
        const { hash, ...body } = entry;
        if (entry.prev !== prev) return fail('The chain is broken here: an entry before it was changed, removed or moved.');
        if (entry.seq !== seq + 1) return fail('An entry is missing or out of order.');
        if (hashOf(body) !== hash) return fail('This entry was changed after it was written.');
        if (lastAt && entry.at - lastAt > GAP_WARNING_MS) warnings.push(`There is a gap of more than a day before entry ${entry.seq}. Reqzen may simply not have been running.`);
        prev = hash; seq = entry.seq; lastAt = Number(entry.at) || lastAt;
      }
      return { ok: true, entries: all.length, warnings };
    },
    /** The latest entries, newest first. */
    read(limit = 200) { return lines().slice(-Math.min(MAX_READ, Math.max(1, limit))).map(parse).filter(Boolean).reverse(); },
    /** The whole log as it is on disk, with the verification result first, for the user to save or share. */
    export() { const v = this.verify(); return { verification: v, text: lines().join('\n') }; },
  };
}

module.exports = { createAudit, hashOf, GENESIS };
