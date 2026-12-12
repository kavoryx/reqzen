'use strict';
// The optional rule-pack registry (step S47, SEC-N16): a static JSON file at a URL the user types. Nothing here runs unless the user asks
// for it. The index lists packs with a pinned SHA-256 of each pack's bytes; a downloaded pack whose hash differs is refused, so a changed
// file at the same address cannot slip in. Only https is used, or http to this computer (for a registry you host locally).
const crypto = require('node:crypto');

const MAX_INDEX_BYTES = 1024 * 1024;
const MAX_PACK_BYTES = 600 * 1024;
const MAX_ENTRIES = 200;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function allowedUrl(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { return { ok: false, reason: 'That is not a web address.' }; }
  if (u.username || u.password) return { ok: false, reason: 'Web addresses with a user name or password are not used.' };
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname);
  if (u.protocol === 'https:' || (u.protocol === 'http:' && loopback)) return { ok: true, url: u.toString() };
  return { ok: false, reason: 'Use an https address (plain http is only allowed for this computer).' };
}

/** The packs a registry index lists. Entries that are not well formed are skipped and counted, never trusted partly. */
function parseIndex(textOrObject, baseUrl = '') {
  let data = textOrObject;
  if (typeof textOrObject === 'string') { try { data = JSON.parse(textOrObject); } catch { return { ok: false, problems: ['The registry is not valid JSON.'], packs: [], skipped: 0 }; } }
  if (!isObject(data) || data.v !== 1 || !Array.isArray(data.packs)) return { ok: false, problems: ['The registry must look like { "v": 1, "packs": [ ... ] }.'], packs: [], skipped: 0 };
  const packs = [];
  let skipped = 0;
  for (const p of data.packs.slice(0, MAX_ENTRIES)) {
    let url = '';
    try { url = p && typeof p.url === 'string' ? new URL(p.url, baseUrl || undefined).toString() : ''; } catch { url = ''; }
    const ok = isObject(p) && /^[a-z0-9][a-z0-9-]{1,63}$/.test(String(p.id)) && /^\d+\.\d+\.\d+$/.test(String(p.version)) && typeof p.name === 'string' && p.name && /^[0-9a-f]{64}$/.test(String(p.sha256)) && allowedUrl(url).ok;
    if (!ok) { skipped += 1; continue; }
    packs.push({ id: p.id, version: p.version, name: String(p.name).slice(0, 80), author: String(p.author || '').slice(0, 80), description: String(p.description || '').slice(0, 300), url, sha256: p.sha256 });
  }
  return { ok: true, problems: [], packs, skipped: skipped + Math.max(0, data.packs.length - MAX_ENTRIES) };
}

async function fetchText(url, { fetchFn = globalThis.fetch, maxBytes = MAX_INDEX_BYTES, timeoutMs = 10000 } = {}) {
  const allowed = allowedUrl(url);
  if (!allowed.ok) return { ok: false, problems: [allowed.reason] };
  try {
    const response = await fetchFn(allowed.url, { redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'application/json' } });
    if (!response.ok) return { ok: false, problems: [`The server answered ${response.status}.`] };
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > maxBytes) return { ok: false, problems: ['The file is larger than allowed.'] };
    return { ok: true, text: bytes.toString('utf8'), bytes };
  } catch (e) { return { ok: false, problems: [e && e.name === 'TimeoutError' ? 'The server did not answer in time.' : 'The address could not be reached.'] }; }
}

/** Downloads a pack and checks it against the hash the registry pinned. The text is returned for inspection; nothing is installed. */
async function fetchPack(url, sha256, options = {}) {
  const got = await fetchText(url, { ...options, maxBytes: MAX_PACK_BYTES });
  if (!got.ok) return got;
  const actual = crypto.createHash('sha256').update(got.bytes).digest('hex');
  if (actual !== String(sha256).toLowerCase()) return { ok: false, problems: ['The downloaded pack does not match the hash the registry lists, so it was refused.'] };
  return { ok: true, text: got.text };
}

module.exports = { allowedUrl, parseIndex, fetchText, fetchPack, MAX_INDEX_BYTES, MAX_PACK_BYTES };
