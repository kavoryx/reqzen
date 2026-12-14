// Rolling backups next to each stored file.
//   <file>.bak                        the previous good content, refreshed on every save
//   <folder>/backups/<name>/<date>.json  one copy per day, newest N kept
//   <folder>/backups/<name>/<label>.json  named snapshots (before a migration or a restore)
const fs = require('fs');
const path = require('path');
const { atomicWriteFileSync } = require('./atomicWrite');

const DEFAULT_KEEP = 7;

function backupDirectory(file) {
  return path.join(path.dirname(file), 'backups', path.basename(file).replace(/\.json$/i, ''));
}
const previousPath = (file) => `${file}.bak`;

function parsesAsJson(bytes) {
  try { JSON.parse(bytes.toString('utf8')); return true; } catch { return false; }
}

function dateStamp(now) {
  return new Date(now).toISOString().slice(0, 10);
}

/**
 * Called before a file is overwritten. Keeps the current content as `.bak` and as today's daily copy, but only when the
 * current content is valid JSON, so a damaged file never replaces a good backup.
 * @returns {boolean} true when a backup was made
 */
function rotate(file, { keep = DEFAULT_KEEP, now = Date.now(), fsImpl = fs } = {}) {
  let bytes;
  try { bytes = fsImpl.readFileSync(file); } catch (error) {
    if (error && error.code === 'ENOENT') return false;
    throw error;
  }
  if (!parsesAsJson(bytes)) return false;
  atomicWriteFileSync(previousPath(file), bytes);
  const directory = backupDirectory(file);
  fsImpl.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const daily = path.join(directory, `${dateStamp(now)}.json`);
  if (!fsImpl.existsSync(daily)) atomicWriteFileSync(daily, bytes);
  prune(file, keep);
  return true;
}

/** Keeps the newest `keep` daily copies. Named snapshots are kept up to 20. */
function prune(file, keep = DEFAULT_KEEP) {
  const directory = backupDirectory(file);
  let names;
  try { names = fs.readdirSync(directory); } catch { return; }
  const daily = names.filter((n) => /^\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().reverse();
  const named = names.filter((n) => n.endsWith('.json') && !/^\d{4}-\d{2}-\d{2}\.json$/.test(n)).sort().reverse();
  for (const name of [...daily.slice(keep), ...named.slice(20)]) {
    try { fs.unlinkSync(path.join(directory, name)); } catch { /* ignore */ }
  }
}

/** A named snapshot of the current content (used before a migration or a restore). Returns its path or ''. */
function snapshotNamed(file, label, now = Date.now()) {
  let bytes;
  try { bytes = fs.readFileSync(file); } catch { return ''; }
  const safe = String(label).replace(/[^A-Za-z0-9._-]/g, '-').slice(0, 60);
  const target = path.join(backupDirectory(file), `${safe}-${new Date(now).toISOString().replace(/[:.]/g, '-')}.json`);
  atomicWriteFileSync(target, bytes);
  prune(file);
  return target;
}

/** Backups for one file, newest first: the rolling copy, then daily and named copies. */
function listBackups(file) {
  const out = [];
  const add = (id, p, kind) => {
    try { const st = fs.statSync(p); out.push({ id, path: p, kind, modified: st.mtimeMs, size: st.size }); } catch { /* missing */ }
  };
  add('previous', previousPath(file), 'previous');
  const directory = backupDirectory(file);
  let names = [];
  try { names = fs.readdirSync(directory).filter((n) => n.endsWith('.json')); } catch { /* none */ }
  const rows = [];
  for (const name of names) {
    try { rows.push({ id: name, path: path.join(directory, name), kind: /^\d{4}-/.test(name) ? 'daily' : 'named', modified: fs.statSync(path.join(directory, name)).mtimeMs, size: fs.statSync(path.join(directory, name)).size }); } catch { /* skip */ }
  }
  rows.sort((a, b) => b.modified - a.modified);
  return [...out, ...rows];
}

/** Deletes every backup of a file (the .bak copy, daily copies and named snapshots). Used after secrets leave a file. */
function scrub(file) {
  fs.rmSync(previousPath(file), { force: true });
  fs.rmSync(backupDirectory(file), { recursive: true, force: true });
}

module.exports = { scrub, rotate, prune, snapshotNamed, listBackups, backupDirectory, previousPath, parsesAsJson, DEFAULT_KEEP };
