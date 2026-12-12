// Secret values (SEC-A02). Saved JSON files hold only a reference such as "tokenType:abc:basic"; the value lives here,
// encrypted with the operating system's protection (Electron safeStorage) in one file. When that protection is not
// available, secrets stay in memory for this session only and are never written.

const fs = require('fs');
const path = require('path');
const storage = require('./storage');

const REF = /^[A-Za-z0-9:_.-]{1,200}$/;
const MAX_VALUE = 20000;

/**
 * @param {{file: string, safeStorage: {isEncryptionAvailable(): boolean, encryptString(s: string): Buffer, decryptString(b: Buffer): string}, onUnavailable?: () => void}} options
 */
function createSecretsStore({ file, safeStorage, onUnavailable }) {
  const memory = new Map();
  let warned = false;

  const available = () => {
    try { return Boolean(safeStorage && safeStorage.isEncryptionAvailable()); } catch { return false; }
  };
  const readBlobs = () => {
    try {
      const data = storage.readJson(file);
      return data && typeof data === 'object' && data.blobs && typeof data.blobs === 'object' ? { ...data.blobs } : {};
    } catch { return {}; }
  };
  // Backups are off on purpose: a copy of the encrypted file is not kept next to the app's other backups.
  const writeBlobs = (blobs) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    storage.writeJson(file, { version: 1, blobs }, { pretty: false, backups: false });
  };
  const check = (ref) => { if (typeof ref !== 'string' || !REF.test(ref)) throw new Error('That is not a valid secret reference.'); };

  return {
    available,
    /** Stores a value. Returns { persisted }: false when it is kept in memory only. */
    set(ref, value) {
      check(ref);
      const text = String(value == null ? '' : value).slice(0, MAX_VALUE);
      if (text === '') { this.delete(ref); return { persisted: true }; }
      memory.set(ref, text);
      if (!available()) {
        if (!warned) { warned = true; if (onUnavailable) onUnavailable(); }
        return { persisted: false };
      }
      const blobs = readBlobs();
      blobs[ref] = safeStorage.encryptString(text).toString('base64');
      writeBlobs(blobs);
      return { persisted: true };
    },
    get(ref) {
      check(ref);
      if (memory.has(ref)) return memory.get(ref);
      if (!available()) return '';
      const blob = readBlobs()[ref];
      if (typeof blob !== 'string') return '';
      try {
        const value = safeStorage.decryptString(Buffer.from(blob, 'base64'));
        memory.set(ref, value);
        return value;
      } catch { return ''; }
    },
    delete(ref) {
      check(ref);
      memory.delete(ref);
      const blobs = readBlobs();
      if (ref in blobs) { delete blobs[ref]; writeBlobs(blobs); }
    },
    has(ref) { check(ref); return memory.has(ref) || typeof readBlobs()[ref] === 'string'; },
  };
}

module.exports = { createSecretsStore, REF };
