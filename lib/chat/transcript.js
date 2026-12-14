// Chat transcript store (step S33, doc 07 section 9). One small JSON file per conversation, redacted before it is written.
//
//   append(dir, sessionId, entry, options)  -> the stored entry
//   load(dir, sessionId)                    -> { sessionId, createdAt, updatedAt, entries } or null
//   list(dir)                               -> [{ sessionId, createdAt, updatedAt, count, title }] newest first
//   remove(dir, sessionId) / prune(dir, options, now)
//
// Entries are { at, role: user|agent|system, kind, text, data? }. Secrets are replaced by [REDACTED] (the same redactor the AI features
// use), values under sensitive keys in `data` are dropped, text is capped, and a session keeps at most 500 entries. The session id must
// match a strict pattern so it can never be used to reach another file. Retention: sessions untouched for `retentionDays` (30) are
// removed, and only the newest `maxSessions` (50) are kept. Wiring these to a preference comes with the chat settings step.

const fs = require('node:fs');
const path = require('node:path');
const storage = require('../storage');
const { redact, sensitiveName } = require('../aiRedaction');

const SESSION_ID = /^[A-Za-z0-9_-]{8,64}$/;
const ROLES = Object.freeze(['user', 'agent', 'system']);
const MAX_TEXT = 4000;
const MAX_ENTRIES = 500;
const MAX_DATA_BYTES = 8000;
const DEFAULTS = Object.freeze({ retentionDays: 30, maxSessions: 50 });
const DAY = 24 * 60 * 60 * 1000;

function fileFor(dir, sessionId) {
  if (typeof sessionId !== 'string' || !SESSION_ID.test(sessionId)) throw new Error('A chat session id may only contain letters, digits, - and _ (8 to 64 characters).');
  if (typeof dir !== 'string' || dir === '') throw new Error('The transcript folder is not set.');
  return path.join(dir, `${sessionId}.json`);
}

/** Copies `data`, dropping values under sensitive names and redacting strings; bounded in depth and size. */
function cleanData(value, depth = 0, key = '') {
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return sensitiveName(key) ? '[REDACTED]' : redact(value).slice(0, 500);
  if (depth >= 4 || value === undefined || typeof value === 'function') return undefined;
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => cleanData(v, depth + 1, key));
  if (typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, 50)) {
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      const cleaned = sensitiveName(k) && typeof v === 'string' ? '[REDACTED]' : cleanData(v, depth + 1, k);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return out;
  }
  return undefined;
}

function makeEntry(entry, now) {
  if (!entry || typeof entry !== 'object') throw new Error('A transcript entry must be an object.');
  if (!ROLES.includes(entry.role)) throw new Error(`A transcript entry role must be one of ${ROLES.join(', ')}.`);
  const out = {
    at: new Date(now).toISOString(),
    role: entry.role,
    kind: typeof entry.kind === 'string' ? entry.kind.replace(/[^a-z0-9-]/gi, '').slice(0, 40) || 'message' : 'message',
    text: redact(typeof entry.text === 'string' ? entry.text : '').slice(0, MAX_TEXT),
  };
  if (entry.data !== undefined) {
    const data = cleanData(entry.data);
    if (data !== undefined && JSON.stringify(data).length <= MAX_DATA_BYTES) out.data = data;
  }
  return out;
}

function append(dir, sessionId, entry, { now = Date.now() } = {}) {
  const file = fileFor(dir, sessionId);
  const made = makeEntry(entry, now);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let current = null;
  try { current = storage.readJson(file); } catch (error) { if (!error || error.code !== 'ENOENT') current = null; }
  const entries = current && Array.isArray(current.entries) ? current.entries : [];
  const next = { sessionId, createdAt: current && current.createdAt ? current.createdAt : made.at, updatedAt: made.at, entries: [...entries, made].slice(-MAX_ENTRIES) };
  storage.writeJson(file, next, { backups: false, pretty: false, mode: 0o600 });
  return made;
}

function load(dir, sessionId) {
  const file = fileFor(dir, sessionId);
  try {
    const data = storage.readJson(file);
    return data && data.sessionId === sessionId && Array.isArray(data.entries) ? data : null;
  } catch { return null; }
}

function list(dir) {
  let names;
  try { names = fs.readdirSync(dir); } catch { return []; }
  const sessions = [];
  for (const name of names) {
    const sessionId = name.endsWith('.json') ? name.slice(0, -5) : '';
    if (!SESSION_ID.test(sessionId)) continue;
    const data = load(dir, sessionId);
    if (!data) continue;
    const first = data.entries.find((e) => e.role === 'user');
    sessions.push({ sessionId, createdAt: data.createdAt, updatedAt: data.updatedAt, count: data.entries.length, title: first ? first.text.slice(0, 80) : '' });
  }
  return sessions.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
}

function remove(dir, sessionId) {
  const file = fileFor(dir, sessionId);
  try { fs.unlinkSync(file); return true; } catch (error) { if (error && error.code === 'ENOENT') return false; throw error; }
}

function prune(dir, { retentionDays = DEFAULTS.retentionDays, maxSessions = DEFAULTS.maxSessions } = {}, now = Date.now()) {
  const days = Number.isFinite(retentionDays) ? Math.max(0, retentionDays) : DEFAULTS.retentionDays;
  const keep = Number.isFinite(maxSessions) ? Math.max(1, Math.floor(maxSessions)) : DEFAULTS.maxSessions;
  const removed = [];
  const sessions = list(dir);
  sessions.forEach((s, index) => {
    const age = now - Date.parse(s.updatedAt);
    if (index >= keep || (Number.isFinite(age) && age > days * DAY)) { if (remove(dir, s.sessionId)) removed.push(s.sessionId); }
  });
  return removed;
}

module.exports = { SESSION_ID, DEFAULTS, MAX_ENTRIES, MAX_TEXT, append, load, list, remove, prune };
