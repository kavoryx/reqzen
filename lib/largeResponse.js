'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const INLINE_LIMIT = 2 * 1024 * 1024; // a response up to this size is returned whole, as before
const PREVIEW_BYTES = 1024 * 1024; // first and last megabyte of a larger response
const MAX_FILE_BYTES = 256 * 1024 * 1024; // beyond this the response is stopped
const KEEP_FILES = 5;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

// Large responses wait in a temporary folder. Each profile has its own, so a response from one profile is never left
// where another profile could list it (step S74). The first profile keeps the folder name earlier versions used.
let scope = '';
function setScope(profileId) { scope = profileId && profileId !== 'default' && /^p-[0-9a-f]{8}$/.test(profileId) ? `-${profileId}` : ''; }
function responseDir() {
  return path.join(os.tmpdir(), `reqzen-responses-${typeof process.getuid === 'function' ? process.getuid() : 'u'}${scope}`);
}

/** Cuts a byte range to whole characters, so a preview never starts or ends in the middle of one. */
function utf8Slice(buffer, fromStart) {
  let start = 0;
  let end = buffer.length;
  if (fromStart) { while (end > start && (buffer[end - 1] & 0xc0) === 0x80) end -= 1; if (end > start && buffer[end - 1] >= 0xc0) end -= 1; }
  else { while (start < end && (buffer[start] & 0xc0) === 0x80) start += 1; }
  return buffer.subarray(start, end).toString('utf8');
}

function prune(dir, now = Date.now()) {
  let names;
  try { names = fs.readdirSync(dir); } catch { return; }
  const files = names.map((name) => {
    try { return { name, time: fs.statSync(path.join(dir, name)).mtimeMs }; } catch { return null; }
  }).filter(Boolean).sort((a, b) => b.time - a.time);
  files.forEach((file, index) => {
    if (index >= KEEP_FILES || now - file.time > MAX_AGE_MS) { try { fs.unlinkSync(path.join(dir, file.name)); } catch { /* already gone */ } }
  });
}

/**
 * Collects a response as it streams in. Small responses stay in memory. When one passes the inline limit it is
 * written to an owner-only temporary file and only the first and last megabyte are kept in memory.
 * `add` returns false when the response is too large to keep and the caller should stop reading.
 */
function createCapture(options = {}) {
  const inlineLimit = options.inlineLimit ?? INLINE_LIMIT;
  const preview = options.previewBytes ?? PREVIEW_BYTES;
  const maxFile = options.maxFileBytes ?? MAX_FILE_BYTES;
  const dir = options.dir || responseDir();
  let total = 0;
  let chunks = [];
  let fd = null;
  let file = null;
  let head = null;
  let tail = Buffer.alloc(0);

  function spill() {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    prune(dir);
    file = path.join(dir, `${crypto.randomBytes(8).toString('hex')}.part`);
    fd = fs.openSync(file, 'wx', 0o600);
    const all = Buffer.concat(chunks);
    chunks = [];
    head = Buffer.from(all.subarray(0, preview));
    tail = Buffer.from(all.subarray(Math.max(0, all.length - preview)));
    fs.writeSync(fd, all);
  }

  return {
    add(chunk) {
      total += chunk.length;
      if (total > maxFile) return false;
      if (fd === null && total <= inlineLimit) { chunks.push(chunk); return true; }
      if (fd === null) spill();
      fs.writeSync(fd, chunk);
      if (head.length < preview) head = Buffer.concat([head, chunk.subarray(0, preview - head.length)]);
      tail = Buffer.concat([tail, chunk]);
      if (tail.length > preview) tail = Buffer.from(tail.subarray(tail.length - preview));
      return true;
    },
    get total() { return total; },
    finish(extension = 'txt') {
      if (fd === null && !file) return { body: Buffer.concat(chunks).toString('utf8') };
      fs.closeSync(fd);
      fd = null;
      const finalName = file.replace(/\.part$/, `.${extension === 'json' ? 'json' : 'txt'}`);
      fs.renameSync(file, finalName);
      file = finalName;
      return {
        body: utf8Slice(head, true),
        large: { file: finalName, totalBytes: total, previewBytes: preview, tail: utf8Slice(tail, false) },
      };
    },
    discard() {
      if (fd !== null) { try { fs.closeSync(fd); } catch { /* closed */ } fd = null; }
      if (file) { try { fs.unlinkSync(file); } catch { /* gone */ } file = null; }
      chunks = [];
    },
  };
}

const registered = new Map();

/** Gives the window an opaque id for a saved response, never a path it could point elsewhere. */
function register(file) {
  const id = crypto.randomBytes(8).toString('hex');
  registered.set(id, file);
  if (registered.size > KEEP_FILES * 2) registered.delete(registered.keys().next().value);
  return id;
}

function fileFor(id) {
  const file = registered.get(id);
  return file && fs.existsSync(file) ? file : null;
}

/** Removes every saved response. Called when the app quits. */
function clearAll() {
  for (const file of registered.values()) { try { fs.unlinkSync(file); } catch { /* already gone */ } }
  registered.clear();
}

module.exports = { register, fileFor, clearAll, createCapture, INLINE_LIMIT, PREVIEW_BYTES, MAX_FILE_BYTES, responseDir, prune, setScope };
