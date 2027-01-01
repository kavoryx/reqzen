// One-time fresh start when Recent APIs and Favorites begin to use the shared API id (lib/apiId.js).
// Before this, GraphQL APIs on one address were all recorded as the same API, so the old lists are not reliable.
//   - Favorites are cleared. The old library file is first copied to library.before-api-id.json, so nothing is lost.
//   - Recent APIs are cleared by hiding the entries that exist now. History itself is not touched and new runs appear again.
//   - Collections and hidden APIs are kept.
// A small marker file records that it has run, so it never runs twice; if a step fails, no marker is written and it is tried again.
const fs = require('fs');
const path = require('path');
const storage = require('./storage');
const library = require('./library');

const MARKER_VERSION = 1;

function migrate({ libraryFile, recentHiddenFile, historyStore, markerFile }) {
  if (!markerFile) return { ran: false, reason: 'no marker file' };
  try {
    const marker = storage.readJson(markerFile);
    if (marker && marker.version >= MARKER_VERSION) return { ran: false, reason: 'already done' };
  } catch { /* no marker yet */ }

  let favouritesCleared = 0;
  if (libraryFile && fs.existsSync(libraryFile)) {
    const backup = path.join(path.dirname(libraryFile), 'library.before-api-id.json');
    if (!fs.existsSync(backup)) fs.copyFileSync(libraryFile, backup);
    const saved = library.load(libraryFile);
    favouritesCleared = saved.favourites.length;
    library.save(libraryFile, { ...saved, favourites: [] });
  }

  let recentCleared = 0;
  if (historyStore && recentHiddenFile) {
    const keys = historyStore.listRecent({ limit: 2000 }).map((entry) => entry.key);
    recentCleared = keys.length;
    let hidden = [];
    try { const rows = storage.readJson(recentHiddenFile); hidden = Array.isArray(rows) ? rows : []; } catch { hidden = []; }
    fs.mkdirSync(path.dirname(recentHiddenFile), { recursive: true });
    storage.writeJson(recentHiddenFile, [...new Set([...hidden, ...keys])].slice(-2000));
  }

  fs.mkdirSync(path.dirname(markerFile), { recursive: true });
  storage.writeJson(markerFile, { version: MARKER_VERSION, at: new Date().toISOString(), favouritesCleared, recentCleared });
  return { ran: true, favouritesCleared, recentCleared };
}

module.exports = { migrate };
