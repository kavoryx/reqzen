// Moves plaintext secrets out of saved files into the secrets store (SEC-A02, S15).
// Order: back up, move, verify by reading back, and only then remove the plaintext. Any failure leaves the file untouched.

const fs = require('fs');
const storage = require('../storage');

/** Counts the plaintext secrets still in token-sources.json without changing anything (the dry run). */
function plan(file) {
  let data;
  try { data = storage.readJson(file); } catch { return { pending: 0 }; }
  const types = data && Array.isArray(data.types) ? data.types : [];
  return { pending: types.filter((t) => t && t.auth === 'basic' && typeof t.basic === 'string' && t.basic !== '').length };
}

/**
 * @returns {{status: 'nothing'|'moved'|'unavailable'|'failed', moved: number, backup?: string, message?: string}}
 */
function migrateTokenTypes({ file, secrets, now = () => new Date() }) {
  const { pending } = plan(file);
  if (pending === 0) return { status: 'nothing', moved: 0 };
  if (!secrets.available()) return { status: 'unavailable', moved: 0, message: 'Secure storage is not available on this computer, so saved credentials stay in the settings file.' };
  let backupFile = '';
  try {
    backupFile = `${file}.before-secrets-${now().toISOString().replace(/[:.]/g, '-')}`;
    fs.copyFileSync(file, backupFile);
    const data = storage.readJson(file);
    const moved = [];
    const rows = data.types.map((t) => {
      if (!(t && t.auth === 'basic' && typeof t.basic === 'string' && t.basic !== '')) return t;
      const ref = `tokenType:${t.id}:basic`;
      secrets.set(ref, t.basic);
      if (secrets.get(ref) !== t.basic) throw new Error('A credential could not be verified in the secure store.');
      moved.push(ref);
      const { basic, ...rest } = t;
      return { ...rest, basic: '', basicRef: ref };
    });
    storage.writeJson(file, { ...data, types: rows });
    // Verify the rewritten file before the plaintext backup is deleted.
    const check = JSON.stringify(storage.readJson(file));
    for (const t of data.types) if (t && t.basic && check.includes(JSON.stringify(t.basic).slice(1, -1))) throw new Error('A credential is still in the settings file.');
    // The save above copied the old content (with the credentials) into the rolling backups; remove those copies.
    storage.scrubBackups(file);
    fs.rmSync(backupFile, { force: true });
    return { status: 'moved', moved: moved.length };
  } catch (error) {
    if (backupFile && fs.existsSync(backupFile)) { fs.copyFileSync(backupFile, file); fs.rmSync(backupFile, { force: true }); }
    return { status: 'failed', moved: 0, message: error instanceof Error ? error.message : 'The credentials could not be moved.' };
  }
}

module.exports = { plan, migrateTokenTypes };
