// The open tabs and their unsaved edits (step S70), kept so a crash or a closed window loses nothing. Drafts are never saved requests,
// and nothing secret is kept: sensitive fields and header lines are left out before the file is written.
const storage = require('../storage');
const secrets = require('../workspace/secrets');

const VERSION = 1;
// The most tabs the file can hold. The limit the person chooses in Settings (2 to 50, default 20) is applied by the page.
const MAX_TABS = 50;
const MAX_DRAFT_BYTES = 200 * 1024;
const MAX_TOTAL_BYTES = 1024 * 1024;
const MAX_TEXT = 200;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v, max = MAX_TEXT) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Header lines are "Name: value". A line whose name or value looks secret is dropped; the rest stay. */
function cleanHeaders(value) {
  if (typeof value !== 'string') return '';
  return value.split('\n').filter((line) => {
    const at = line.indexOf(':');
    if (at < 0) return true;
    return secrets.scan({ name: line.slice(0, at).trim(), value: line.slice(at + 1).trim() }).length === 0 && secrets.scan(line).length === 0;
  }).join('\n');
}

function cleanDraft(raw) {
  if (!isObject(raw)) return null;
  const values = {};
  if (isObject(raw.values)) for (const [k, v] of Object.entries(raw.values)) if (typeof v === 'string') values[text(k, 200)] = v.slice(0, 20000);
  let draft = {
    environmentId: text(raw.environmentId), values, document: text(raw.document, 20000), headers: cleanHeaders(raw.headers).slice(0, 20000),
    body: isObject(raw.body) ? raw.body : null, useAccessToken: raw.useAccessToken === true, acceptIncomplete: raw.acceptIncomplete === true,
  };
  draft = secrets.omit(draft, secrets.scan({ ...draft, headers: '' }));
  let size = 0;
  try { size = JSON.stringify(draft).length; } catch { return null; }
  return size > MAX_DRAFT_BYTES ? null : draft;
}

/** A session read from disk or sent by the page: only what is understood is kept. */
function sanitize(raw) {
  const data = isObject(raw) ? raw : {};
  const seen = new Set();
  const tabs = [];
  let total = 0;
  for (const t of Array.isArray(data.tabs) ? data.tabs : []) {
    if (tabs.length >= MAX_TABS || !isObject(t)) continue;
    const id = text(t.id);
    const operationId = text(t.operationId);
    if (!id || !operationId || seen.has(id)) continue;
    const draft = t.draft ? cleanDraft(t.draft) : null;
    const bytes = draft ? JSON.stringify(draft).length : 0;
    if (total + bytes > MAX_TOTAL_BYTES) continue;
    total += bytes;
    seen.add(id);
    tabs.push({ id, workspaceId: text(t.workspaceId), operationId, title: text(t.title, 120), dirty: t.dirty === true && draft !== null, draft });
  }
  const activeId = typeof data.activeId === 'string' && seen.has(data.activeId) ? data.activeId : (tabs[0] ? tabs[0].id : '');
  return { version: VERSION, activeId, tabs, savedAt: Number.isFinite(data.savedAt) ? data.savedAt : 0 };
}

function load(file) {
  let raw = null;
  try { raw = storage.readJson(file); } catch { raw = null; }
  if (isObject(raw) && raw.version !== undefined && raw.version !== VERSION) return sanitize(null);
  return sanitize(raw);
}

function save(file, raw, now = Date.now()) {
  const clean = { ...sanitize(raw), savedAt: now };
  storage.writeJson(file, clean, { pretty: false, backups: false });
  return clean;
}

function clear(file) {
  storage.writeJson(file, sanitize(null), { pretty: false, backups: false });
}

module.exports = { VERSION, MAX_TABS, MAX_DRAFT_BYTES, MAX_TOTAL_BYTES, sanitize, load, save, clear, cleanHeaders };
