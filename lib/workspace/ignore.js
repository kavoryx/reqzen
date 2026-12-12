// .reqzen-ignore: patterns for paths that are never written to a workspace folder (history, secrets, caches).
// One pattern per line; blank lines and lines starting with # are skipped. `*` matches within one name, `**` across folders,
// a trailing `/` matches a folder and everything in it, and a pattern without a `/` matches that name anywhere.

const DEFAULT_IGNORE = [
  '# Things that never belong in a shared workspace.',
  'history/',
  'secrets/',
  'cache/',
  'caches/',
  '*.tmp',
  '*.log',
  '.DS_Store',
  '',
].join('\n');

const escape = (s) => s.replace(/[.+^${}()|[\]\\]/g, '\\$&');

function toRegExp(pattern) {
  let p = pattern.trim();
  const folder = p.endsWith('/');
  if (folder) p = p.slice(0, -1);
  const anchored = p.startsWith('/');
  if (anchored) p = p.slice(1);
  const hasSlash = p.includes('/');
  let source = '';
  for (let i = 0; i < p.length; i += 1) {
    const c = p[i];
    if (c === '*' && p[i + 1] === '*') { source += '.*'; i += 1; if (p[i + 1] === '/') i += 1; } else if (c === '*') source += '[^/]*';
    else if (c === '?') source += '[^/]';
    else source += escape(c);
  }
  const prefix = anchored || hasSlash ? '^' : '^(?:.*/)?';
  return new RegExp(`${prefix}${source}${folder ? '(?:/.*)?' : '(?:/.*)?'}$`);
}

/** @returns {{ test(path: string): boolean, patterns: string[] }} */
function parse(text) {
  const patterns = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#')).slice(0, 500);
  const rules = patterns.filter((p) => p.length <= 300).map((p) => ({ p, re: toRegExp(p) }));
  return { patterns, test: (relPath) => { const clean = String(relPath).replace(/\\/g, '/').replace(/^\.?\//, ''); return rules.some((r) => r.re.test(clean)); } };
}

module.exports = { parse, DEFAULT_IGNORE };
