'use strict';
// Remembers which installers were verified and handed to the operating system, so a bad update can be undone (step S68).
// A rollback never trusts a file just because it is in the folder: it is checked against its recorded checksum again.
const fs = require('node:fs');
const path = require('node:path');
const storage = require('../storage');
const { compareVersions } = require('./feed');
const { verifyFile } = require('./verify');

const MAX_HISTORY = 5;

function createStateStore(file) {
  const read = () => {
    try {
      const data = storage.readJson(file);
      if (data && Array.isArray(data.history)) {
        return { version: 1, channel: data.channel === 'beta' ? 'beta' : 'stable', lastCheck: typeof data.lastCheck === 'string' ? data.lastCheck : '', history: data.history.filter((h) => h && typeof h.version === 'string' && typeof h.file === 'string' && /^[a-f0-9]{64}$/.test(String(h.sha256))).slice(0, MAX_HISTORY) };
      }
    } catch { /* first run, or a damaged file: start empty */ }
    return { version: 1, channel: 'stable', lastCheck: '', history: [] };
  };
  const write = (state) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    storage.writeJson(file, state);
    return state;
  };
  return {
    read,
    setChannel(channel) { const s = read(); s.channel = channel === 'beta' ? 'beta' : 'stable'; return write(s); },
    setLastCheck(iso) { const s = read(); s.lastCheck = iso; return write(s); },
    /** Records an installer that passed verification and was handed to the system. Older entries beyond the limit are forgotten. */
    recordInstalled(entry) {
      const s = read();
      s.history = [{ version: entry.version, file: entry.file, sha256: entry.sha256, installedAt: entry.installedAt }, ...s.history.filter((h) => h.version !== entry.version)]
        .sort((a, b) => compareVersions(b.version, a.version)).slice(0, MAX_HISTORY);
      return write(s);
    },
    forget(version) { const s = read(); s.history = s.history.filter((h) => h.version !== version); return write(s); },
  };
}

/**
 * The newest recorded installer older than `current` whose file still exists and still matches its checksum.
 * @returns {Promise<{version: string, file: string, sha256: string} | null>}
 */
async function previousInstaller(store, current) {
  for (const h of store.read().history.filter((x) => compareVersions(x.version, current) < 0)) {
    if (!fs.existsSync(h.file)) continue;
    const checked = await verifyFile(h.file, { size: fs.statSync(h.file).size, sha256: h.sha256 });
    if (checked.ok) return h;
  }
  return null;
}

module.exports = { createStateStore, previousInstaller, MAX_HISTORY };
