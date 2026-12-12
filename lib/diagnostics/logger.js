// A local log: JSON lines, rotated (5 files x 1 MB), every line redacted. Nothing here touches the network.
const fs = require('fs');
const path = require('path');
const { redactForModel } = require('../redaction');

const LEVELS = ['debug', 'info', 'warn', 'error'];

function createLogger({ dir, maxFiles = 5, maxBytes = 1024 * 1024, now = () => new Date(), redact = (v) => redactForModel(v), secrets = () => [] }) {
  const file = (n) => path.join(dir, n === 0 ? 'app.log' : `app.${n}.log`);
  const safe = (value) => redactForModel(redact(value), { secrets: secrets() });
  function rotate() {
    fs.rmSync(file(maxFiles - 1), { force: true });
    for (let n = maxFiles - 2; n >= 0; n -= 1) if (fs.existsSync(file(n))) fs.renameSync(file(n), file(n + 1));
  }
  function write(level, event, data) {
    const lvl = LEVELS.includes(level) ? level : 'info';
    const line = JSON.stringify({ time: now().toISOString(), level: lvl, event: safe(String(event)).slice(0, 200), data: data === undefined ? undefined : safe(data) }) + '\n';
    const bytes = Buffer.byteLength(line);
    fs.mkdirSync(dir, { recursive: true });
    let size = 0;
    try { size = fs.statSync(file(0)).size; } catch { /* first line */ }
    if (size > 0 && size + bytes > maxBytes) rotate();
    fs.appendFileSync(file(0), line);
  }
  /** The newest `count` lines, oldest first. */
  function tail(count = 200) {
    const lines = [];
    for (let n = maxFiles - 1; n >= 0; n -= 1) {
      try { lines.push(...fs.readFileSync(file(n), 'utf8').split('\n').filter(Boolean)); } catch { /* missing */ }
    }
    return lines.slice(-count);
  }
  const api = { write, tail, files: () => Array.from({ length: maxFiles }, (_, n) => file(n)).filter((f) => fs.existsSync(f)) };
  for (const level of LEVELS) api[level] = (event, data) => write(level, event, data);
  return api;
}

module.exports = { createLogger, LEVELS };
