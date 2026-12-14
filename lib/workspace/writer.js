// Writes a bundle (see convert.js) to a workspace folder (step S67). Safe by construction:
//  - every path comes from a slug, so nothing can leave the folder, and symbolic links are never followed;
//  - nothing secret-looking is written (see secrets.js), and anything an .reqzen-ignore pattern matches is skipped;
//  - a file is replaced atomically and only when its bytes change, so a save without edits changes nothing on disk;
//  - files this program wrote earlier and that are no longer in the workspace are removed, and no other file is touched.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { atomicWriteFileSync } = require('../storage/atomicWrite');
const { SCHEMA, KINDS, stringify, slug, uniqueStems, sortBy, MAX_FILE_BYTES } = require('./format');
const ignore = require('./ignore');
const secrets = require('./secrets');

const MANAGED = ['environments', 'requests', 'flows', 'overrides'];
const hash = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 6);
const nameOfRequest = (r) => (r.kind === 'api' ? require('./convert').itemName(r.item) : r.name);

/** Every file of the workspace as { relativePath: object }, before the secret scan and the ignore rules. */
function layout(bundle) {
  const files = new Map();
  const w = bundle.workspace || {};
  files.set('workspace.json', { schema: SCHEMA, kind: KINDS.workspace, id: w.id, name: w.name, defaults: w.defaults || {} });
  const envs = sortBy(bundle.environments || [], 'name', 'id');
  uniqueStems(envs, (e) => e.name, 'environment').forEach((stem, i) => files.set(`environments/${stem}.json`, { schema: SCHEMA, kind: KINDS.environment, ...envs[i] }));
  const byFolder = new Map();
  for (const r of bundle.requests || []) byFolder.set(slug(r.folder, 'saved'), [...(byFolder.get(slug(r.folder, 'saved')) || []), r]);
  for (const [folder, list] of [...byFolder].sort(([a], [b]) => (a < b ? -1 : 1))) {
    const sorted = sortBy(list, nameOfRequest, (r) => (r.kind === 'api' ? JSON.stringify(r.item) : r.id));
    uniqueStems(sorted, nameOfRequest, 'request').forEach((stem, i) => {
      const { folder: _folder, kind: type, ...rest } = sorted[i];
      files.set(`requests/${folder}/${stem}.request.json`, { schema: SCHEMA, kind: KINDS.request, type, ...rest });
    });
  }
  const flows = sortBy(bundle.flows || [], 'name', 'id');
  uniqueStems(flows, (f) => f.name, 'flow').forEach((stem, i) => files.set(`flows/${stem}.flow.json`, { schema: SCHEMA, kind: KINDS.flow, ...flows[i] }));
  for (const o of sortBy(bundle.overrides || [], 'identity')) files.set(`overrides/${slug(o.operationId, 'operation')}-${hash(o.identity)}.json`, { schema: SCHEMA, kind: KINDS.override, ...o });
  return files;
}

/**
 * @returns {{ files: Map<string,string>, omitted: Array<{file,path,reason}>, ignored: string[] }}
 * `onFinding: 'omit'` leaves the secret-looking values out and reports them; `'block'` returns them as `blocked` and builds nothing.
 */
function build(bundle, { onFinding = 'omit', ignoreText } = {}) {
  const rules = ignore.parse(ignoreText === undefined ? bundle.ignore ?? ignore.DEFAULT_IGNORE : ignoreText);
  const out = new Map();
  const omitted = [];
  const ignored = [];
  for (const [rel, data] of layout(bundle)) {
    if (rel !== 'workspace.json' && rules.test(rel)) { ignored.push(rel); continue; }
    const findings = secrets.scan(data);
    for (const f of findings) omitted.push({ file: rel, path: f.path, reason: f.reason, label: secrets.describe(rel, f.path) });
    const text = stringify(findings.length && onFinding === 'omit' ? secrets.omit(data, findings) : data);
    if (Buffer.byteLength(text) > MAX_FILE_BYTES) throw new Error(`${rel} is larger than ${MAX_FILE_BYTES / 1024 / 1024} MB.`);
    out.set(rel, text);
  }
  if (onFinding === 'block' && omitted.length) return { files: new Map(), blocked: omitted, omitted: [], ignored };
  return { files: out, omitted, ignored, blocked: [] };
}

const isLink = (p) => { try { return fs.lstatSync(p).isSymbolicLink(); } catch { return false; } };

function existingSchema(dir) {
  try { const w = JSON.parse(fs.readFileSync(path.join(dir, 'workspace.json'), 'utf8')); return Number.isInteger(w.schema) ? w.schema : null; } catch { return null; }
}

function listManaged(dir) {
  const found = [];
  const walk = (rel) => {
    const abs = path.join(dir, rel);
    let entries = [];
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const r = `${rel}/${e.name}`;
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) walk(r); else if (e.isFile() && e.name.endsWith('.json')) found.push(r);
    }
  };
  for (const m of MANAGED) walk(m);
  return found;
}

/** Whether a file was written by this program: valid JSON that carries one of our kinds. Nothing else is ever removed. */
function isOurs(abs) {
  try { const d = JSON.parse(fs.readFileSync(abs, 'utf8')); return !!d && Object.values(KINDS).includes(d.kind) && Number.isInteger(d.schema); } catch { return false; }
}

function write(dir, bundle, options = {}) {
  const root = path.resolve(dir);
  if (isLink(root)) return { ok: false, problems: ['The workspace folder is a symbolic link, which is not followed.'] };
  const schema = existingSchema(root);
  if (schema !== null && schema > SCHEMA) return { ok: false, problems: [`This folder was made by a newer version of the app (format ${schema}). Update the app before saving into it.`] };
  const ignoreFile = path.join(root, '.reqzen-ignore');
  let onDisk = null;
  try { if (!isLink(ignoreFile)) onDisk = fs.readFileSync(ignoreFile, 'utf8'); } catch { /* none yet */ }
  const ignoreText = bundle.ignore ?? onDisk ?? ignore.DEFAULT_IGNORE;
  const built = build(bundle, { ...options, ignoreText });
  if (built.blocked.length) return { ok: false, blocked: built.blocked, problems: [`${built.blocked.length} value(s) look like secrets, so nothing was saved.`] };
  const result = { ok: true, written: [], unchanged: [], removed: [], omitted: built.omitted, ignored: built.ignored, problems: [] };
  fs.mkdirSync(root, { recursive: true });
  for (const [rel, text] of built.files) {
    const abs = path.resolve(root, rel);
    if (path.relative(root, abs).startsWith('..') || path.isAbsolute(path.relative(root, abs))) { result.problems.push(`${rel}: outside the folder, skipped.`); continue; }
    let dirOk = true;
    for (let p = path.dirname(abs); p !== root && dirOk; p = path.dirname(p)) if (isLink(p)) dirOk = false;
    if (!dirOk || isLink(abs)) { result.problems.push(`${rel}: a symbolic link is in the way, skipped.`); continue; }
    let current = null;
    try { current = fs.readFileSync(abs, 'utf8'); } catch { /* new file */ }
    if (current === text) { result.unchanged.push(rel); continue; }
    atomicWriteFileSync(abs, text, { mode: 0o644 });
    result.written.push(rel);
  }
  if (!fs.existsSync(ignoreFile) && !isLink(ignoreFile)) atomicWriteFileSync(ignoreFile, ignoreText, { mode: 0o644 });
  const keep = new Set(built.files.keys());
  const rules = ignore.parse(ignoreText);
  for (const rel of listManaged(root)) {
    if (keep.has(rel) || rules.test(rel)) continue;
    const abs = path.join(root, rel);
    if (isOurs(abs)) { fs.unlinkSync(abs); result.removed.push(rel); }
  }
  for (const m of MANAGED) { // tidy folders that are now empty
    const walkUp = (rel) => { const abs = path.join(root, rel); try { for (const e of fs.readdirSync(abs, { withFileTypes: true })) if (e.isDirectory()) walkUp(`${rel}/${e.name}`); if (!fs.readdirSync(abs).length) fs.rmdirSync(abs); } catch { /* not there */ } };
    if (m === 'requests') { try { for (const e of fs.readdirSync(path.join(root, m), { withFileTypes: true })) if (e.isDirectory()) walkUp(`${m}/${e.name}`); } catch { /* none */ } }
  }
  return result;
}

module.exports = { build, write, layout, listManaged };
