// Read and write JSON files safely: atomic writes, rolling backups, and automatic recovery from the newest valid backup
// when a file is truncated, empty or damaged. The on-disk format stays plain JSON, so older app versions can still read it.
const fs = require('fs');
const path = require('path');
const { atomicWriteFileSync } = require('./atomicWrite');
const backup = require('./backup');

const events = [];
const MAX_EVENTS = 100;
function record(type, file, detail) {
  events.push({ time: new Date().toISOString(), type, file: path.basename(file), detail: detail || '' });
  if (events.length > MAX_EVENTS) events.shift();
}
const getEvents = () => events.slice();
const clearEvents = () => { events.length = 0; };

/**
 * Writes `data` as JSON atomically. Unless `backups` is false, the previous valid content is kept as `.bak` and as the
 * day's copy first. A backup problem never blocks the save; it is recorded as an event.
 */
function writeJson(file, data, { pretty = true, mode = 0o600, backups = true, keep = backup.DEFAULT_KEEP } = {}) {
  const text = pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
  if (text === undefined) throw new Error('The value cannot be saved as JSON.');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (backups) {
    try { backup.rotate(file, { keep }); } catch (error) { record('backup-failed', file, error && error.message); }
  }
  atomicWriteFileSync(file, text, { mode });
  return data;
}

function parseAndValidate(text, validate) {
  const data = JSON.parse(text);
  if (validate && validate(data) === false) throw new Error('The stored data has an invalid format.');
  return data;
}

/**
 * Reads a JSON file. A missing file throws the original ENOENT error, as before. A damaged file (not JSON, empty, or
 * failing `validate`) is replaced by the newest valid backup, which is also written back as the main file; if no backup
 * is valid the original parse error is thrown, so callers keep their existing fallback.
 */
function readJson(file, { validate } = {}) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (error) { throw error; }
  try {
    return parseAndValidate(text, validate);
  } catch (originalError) {
    for (const candidate of backup.listBackups(file)) {
      let data;
      try { data = parseAndValidate(fs.readFileSync(candidate.path, 'utf8'), validate); } catch { continue; }
      try { backup.snapshotNamed(file, 'damaged'); } catch { /* keep going */ }
      try { atomicWriteFileSync(file, fs.readFileSync(candidate.path)); } catch (writeError) { record('restore-failed', file, writeError && writeError.message); }
      record('recovered', file, `restored from ${candidate.kind} backup ${candidate.id}`);
      return data;
    }
    record('unrecoverable', file, originalError && originalError.message);
    throw originalError;
  }
}

/** Restores one named backup (from listBackups) as the main file, keeping the current content as a snapshot first. */
function restore(file, id) {
  const candidate = backup.listBackups(file).find((b) => b.id === id);
  if (!candidate) throw new Error('That backup no longer exists.');
  const bytes = fs.readFileSync(candidate.path);
  if (!backup.parsesAsJson(bytes)) throw new Error('That backup is not valid JSON and was not restored.');
  backup.snapshotNamed(file, 'before-restore');
  atomicWriteFileSync(file, bytes);
  record('restored', file, `restored backup ${candidate.id}`);
}

/** Removes a store (after keeping a snapshot), so the app starts that store from its defaults. */
function reset(file) {
  backup.snapshotNamed(file, 'before-reset');
  try { fs.unlinkSync(file); } catch (error) { if (!error || error.code !== 'ENOENT') throw error; }
  record('reset', file, '');
}

module.exports = { writeJson, readJson, restore, reset, getEvents, clearEvents };
