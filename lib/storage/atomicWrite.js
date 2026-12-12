// Writes a file so that a crash or error at any point leaves either the old content or the new content, never a mix.
// Steps: write a temporary file in the same folder, flush it to disk, rename it over the target, flush the folder.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

/**
 * @param {string} file target path
 * @param {string|Buffer} data content
 * @param {{mode?: number, fsImpl?: object}} options `fsImpl` lets tests simulate failures (openSync, writeSync, fsyncSync, closeSync, renameSync, unlinkSync, mkdirSync).
 */
function atomicWriteFileSync(file, data, { mode = 0o600, fsImpl = fs } = {}) {
  const directory = path.dirname(file);
  fsImpl.mkdirSync(directory, { recursive: true });
  const temporary = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
  let fd = null;
  try {
    fd = fsImpl.openSync(temporary, 'wx', mode);
    const buffer = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    let written = 0;
    while (written < buffer.length) written += fsImpl.writeSync(fd, buffer, written, buffer.length - written);
    fsImpl.fsyncSync(fd);
    fsImpl.closeSync(fd);
    fd = null;
    fsImpl.renameSync(temporary, file);
  } catch (error) {
    if (fd !== null) { try { fsImpl.closeSync(fd); } catch { /* the original error is more useful */ } }
    try { fsImpl.unlinkSync(temporary); } catch (cleanupError) {
      if (cleanupError && cleanupError.code !== 'ENOENT') {
        throw new AggregateError([error, cleanupError], 'Could not save the file or remove its temporary file.');
      }
    }
    throw error;
  }
  // Flush the folder entry so the rename itself survives a power loss. Not supported everywhere (for example Windows).
  try {
    const dirFd = fsImpl.openSync(directory, 'r');
    try { fsImpl.fsyncSync(dirFd); } finally { fsImpl.closeSync(dirFd); }
  } catch { /* best effort */ }
}

module.exports = { atomicWriteFileSync };
