// This project is published as open source, so its files hold no organisation-specific data: no real email addresses, no internal hosts,
// and (when REQZEN_BANNED_TERMS lists them, comma separated) none of the terms a maintainer's own organisation wants kept out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'app', 'release', 'out', 'results', 'report', 'baselines', 'coverage', 'dist']);
const TEXT = /\.(js|cjs|mjs|ts|tsx|json|md|yml|yaml|css|html|proto|graphqls|graphql|txt|sh)$/i;
const SKIP_FILES = new Set(['package-lock.json']);

function* walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) { if (!SKIP_DIRS.has(entry.name)) yield* walk(path.join(dir, entry.name)); continue; }
    if (entry.isFile() && TEXT.test(entry.name) && !SKIP_FILES.has(entry.name)) yield path.join(dir, entry.name);
  }
}

// Addresses that are safe by construction: reserved example and test names, local placeholders, and the public code host.
const SAFE_DOMAIN = /(^|\.)(example\.(com|org|net|test)|example|test|invalid|localhost|local|github\.com|users\.noreply\.github\.com|host\.com)$/i;
const EMAIL = /\b[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)\b/g;

test('no real email addresses are written in the repository', () => {
  const found = [];
  for (const file of walk(root)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(EMAIL)) {
      if (SAFE_DOMAIN.test(match[1])) continue;
      // npm package scopes such as @types/node have no dot-domain after the @, so they never match; a version like pkg@1.2.3 is not an address.
      if (/^\d+(\.\d+)+$/.test(match[1])) continue;
      found.push(`${path.relative(root, file)}: ${match[0]}`);
    }
  }
  assert.deepEqual(found, []);
});

test('the terms a maintainer lists in REQZEN_BANNED_TERMS appear nowhere', () => {
  const banned = String(process.env.REQZEN_BANNED_TERMS || '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
  if (!banned.length) return;
  const found = [];
  for (const file of walk(root)) {
    const text = fs.readFileSync(file, 'utf8').toLowerCase();
    for (const term of banned) if (text.includes(term)) found.push(`${path.relative(root, file)}: ${term}`);
  }
  assert.deepEqual(found, []);
});
