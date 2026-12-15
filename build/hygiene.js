'use strict';
// Public-repository hygiene gate (step S68, docs/15 section 2). Run before every release and on every pull request.
//   node build/hygiene.js [--root DIR] [--require-terms]
//   1. banned terms: the list is private. It comes from the variable REQZEN_BANNED_TERMS (comma or new-line separated) or from the
//      file named by REQZEN_BANNED_TERMS_FILE (kept outside the repository). It is never committed and a hit never prints the term.
//      With --require-terms (used by the release workflow) a missing list fails the run.
//   2. secrets: patterns for common credential formats. A match is allowed only when the value is obviously fake
//      (it contains FAKE, EXAMPLE, DUMMY, PLACEHOLDER, SAMPLE, REDACTED, a run of X or a test-only marker), which is also the fixture rule.
//   Exit status 1 when anything is found. Output is file:line and the kind of problem, never the matched value.
const fs = require('node:fs');
const path = require('node:path');

const SKIP_DIRS = new Set(['node_modules', '.git', 'release', 'dist', 'out', 'build-output', 'results', 'report', 'test-results', 'eval/out']);
const SKIP_PATHS = [/^app\//, /^website\/assets\//, /^e2e\/baselines\//, /^package-lock\.json$/, /^THIRD-PARTY-NOTICES\.md$/, /^sbom\.cdx\.json$/, /^lib\/update\/release-keys\.json$/];
const BINARY = /\.(png|jpe?g|gif|ico|icns|dmg|exe|zip|gz|tgz|pdf|woff2?|ttf|otf|mp4|mov|webp|bin|pem\.enc)$/i;
const MAX_BYTES = 1024 * 1024;

// The fake markers a value must carry to be allowed. Anything that looks like a secret without one is a finding.
const FAKE = /(fake|example|dummy|placeholder|sample|redacted|changeme|not-a-real|test|mock|demo|x{6,}|0{8,}|1234567890|\*{4,}|<[^>]+>|\$\{)/i;

/** Shannon entropy in bits per character. Random credentials score high; sentences and kebab-case names score low. */
function entropy(text) {
  const counts = new Map();
  for (const ch of text) counts.set(ch, (counts.get(ch) || 0) + 1);
  let bits = 0;
  for (const n of counts.values()) { const p = n / text.length; bits -= p * Math.log2(p); }
  return bits;
}
/** A value assigned to "token", "password"... is only a finding when it could be a real credential: not a readable kebab-case or snake_case name. */
const looksRandom = (value) => !/^[a-z]+(?:[-_.][a-z0-9]+)+$/.test(value) && entropy(value) >= 3.4;

const SECRET_PATTERNS = [
  { kind: 'private key block', re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED |PGP )?PRIVATE KEY(?: BLOCK)?-----/ },
  { kind: 'AWS access key id', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { kind: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/ },
  { kind: 'Slack token', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/ },
  { kind: 'JSON web token', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { kind: 'credential assignment', re: /\b(?:api[_-]?key|secret|token|password|passwd|client[_-]?secret)\b["']?\s*[:=]\s*["']([A-Za-z0-9/+_=.-]{20,})["']/i, group: 1, onlyIf: looksRandom },
];

function parseTerms(text) {
  return String(text || '').split(/[\n,]/).map((t) => t.trim()).filter((t) => t.length >= 3);
}

function loadTerms(env = process.env) {
  const terms = parseTerms(env.REQZEN_BANNED_TERMS);
  if (env.REQZEN_BANNED_TERMS_FILE) {
    try { terms.push(...parseTerms(fs.readFileSync(env.REQZEN_BANNED_TERMS_FILE, 'utf8'))); } catch { /* reported by the caller as "no list" */ }
  }
  return [...new Set(terms.map((t) => t.toLowerCase()))];
}

function* files(root, rel = '') {
  let entries;
  try { entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true }); } catch { return; }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const childRel = rel ? `${rel}/${e.name}` : e.name;
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name) && !SKIP_DIRS.has(childRel)) yield* files(root, childRel); } else if (e.isFile() && !BINARY.test(e.name) && !SKIP_PATHS.some((re) => re.test(childRel))) yield childRel;
  }
}

/** @returns {{ok: boolean, findings: {file: string, line: number, kind: string}[], scanned: number, termsConfigured: boolean}} */
function scan(root, { terms = [], requireTerms = false } = {}) {
  const findings = [];
  let scanned = 0;
  if (requireTerms && terms.length === 0) findings.push({ file: '(configuration)', line: 0, kind: 'the banned-terms list is not configured (REQZEN_BANNED_TERMS or REQZEN_BANNED_TERMS_FILE)' });
  for (const rel of files(root)) {
    let text;
    try {
      if (fs.statSync(path.join(root, rel)).size > MAX_BYTES) continue;
      text = fs.readFileSync(path.join(root, rel), 'utf8');
    } catch { continue; }
    if (text.includes('\u0000')) continue;
    scanned += 1;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const lower = line.toLowerCase();
      for (const term of terms) if (lower.includes(term)) { findings.push({ file: rel, line: i + 1, kind: 'a banned term' }); break; }
      for (const p of SECRET_PATTERNS) {
        const m = p.re.exec(line);
        if (!m) continue;
        const value = p.group ? m[p.group] : m[0];
        if (p.onlyIf && !p.onlyIf(value)) continue;
        if (p.kind !== 'private key block' && FAKE.test(`${value} ${line}`)) continue;
        findings.push({ file: rel, line: i + 1, kind: `a possible ${p.kind} without a fake-value marker` });
      }
    }
    // A file name can carry a banned term too.
    for (const term of terms) if (rel.toLowerCase().includes(term)) findings.push({ file: rel, line: 0, kind: 'a banned term in the file name' });
  }
  return { ok: findings.length === 0, findings, scanned, termsConfigured: terms.length > 0 };
}

function main(argv, env = process.env) {
  const rootIndex = argv.indexOf('--root');
  const root = path.resolve(rootIndex === -1 ? path.join(__dirname, '..') : argv[rootIndex + 1]);
  const terms = loadTerms(env);
  const result = scan(root, { terms, requireTerms: argv.includes('--require-terms') });
  for (const f of result.findings) console.error(`${f.file}${f.line ? `:${f.line}` : ''}  ${f.kind}`);
  if (!result.termsConfigured && !argv.includes('--require-terms')) console.log('Note: no banned-terms list is configured, so only the secret check ran.');
  console.log(`${result.scanned} files checked, ${result.findings.length} finding${result.findings.length === 1 ? '' : 's'}.`);
  return result.ok ? 0 : 1;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { scan, loadTerms, parseTerms, entropy, looksRandom, SECRET_PATTERNS, FAKE };
