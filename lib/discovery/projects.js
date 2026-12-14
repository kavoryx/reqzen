'use strict';
// Finds likely API projects in the folders developers usually keep code in (step S42, doc 09 section 3).
// Privacy rules: this lists folder NAMES only. It never reads a file, never follows a link, never leaves the few conventional folders
// below (one level deep), and never uses the network. API counts come later, from the normal project finder, and only for cards the page shows.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { MANIFEST } = require('../projectFinder');

const ROOT_NAMES = ['code', 'Code', 'projects', 'Projects', 'dev', 'Dev', 'src', 'workspace', 'Workspace', 'repos', 'Repos', 'git', 'Developer', path.join('Documents', 'GitHub'), path.join('Documents', 'code'), path.join('Documents', 'Projects')];
const SKIP = new Set(['node_modules', 'target', 'build', 'dist', 'out', 'bin', 'obj', '__pycache__', 'vendor']);
const MAX_ENTRIES_PER_ROOT = 300;
const MAX_CANDIDATES = 12;

function looksLikeProject(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return ''; }
  let sawSrc = false;
  for (const entry of entries.slice(0, 400)) {
    if (entry.isSymbolicLink()) continue;
    if (entry.isFile() && MANIFEST.test(entry.name)) return entry.name;
    if (entry.isDirectory() && entry.name === 'src') sawSrc = true;
  }
  return sawSrc ? 'src' : '';
}

/** Candidate project folders, most recently changed first. `home` and `roots` can be given for tests. */
function discoverCandidates({ home = os.homedir(), roots = ROOT_NAMES, limit = MAX_CANDIDATES, exclude = [] } = {}) {
  // A folder is left out whichever way it is spelled: as given, or by its real path (case-insensitive disks and links).
  const skipPaths = new Set();
  for (const p of exclude) {
    const resolved = path.resolve(String(p));
    skipPaths.add(resolved);
    try { skipPaths.add(fs.realpathSync.native(resolved)); } catch { /* the folder may be gone; the plain path still counts */ }
  }
  const found = [];
  const seen = new Set();
  for (const name of roots) {
    const root = path.join(home, name);
    let rootStat;
    try { rootStat = fs.lstatSync(root); } catch { continue; }
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) continue;
    let entries;
    try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries.slice(0, MAX_ENTRIES_PER_ROOT)) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith('.') || SKIP.has(entry.name)) continue;
      const dir = path.join(root, entry.name);
      // `code` and `Code` are the same folder on a case-insensitive disk (macOS, Windows), so de-duplicate by the real path.
      let key = dir;
      try { key = fs.realpathSync.native(dir); } catch { /* keep the plain path */ }
      if (seen.has(key) || skipPaths.has(dir) || skipPaths.has(key)) continue;
      seen.add(key);
      const manifest = looksLikeProject(dir);
      if (!manifest) continue;
      let modified = 0;
      try { modified = fs.statSync(dir).mtimeMs; } catch { /* keep 0 */ }
      found.push({ name: entry.name, path: dir, manifest, modifiedAt: modified, rootName: name });
    }
  }
  found.sort((a, b) => b.modifiedAt - a.modifiedAt || a.name.localeCompare(b.name));
  return found.slice(0, Math.max(0, limit));
}

module.exports = { discoverCandidates, ROOT_NAMES, MAX_CANDIDATES };
