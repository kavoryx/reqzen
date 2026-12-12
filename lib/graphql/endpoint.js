// GraphQL endpoint detection (step S25): read the configured path from application.yml / .properties text.
// The readers are deliberately tolerant: comments, several YAML documents (profiles), quotes, ${VAR:default}
// placeholders and relaxed binding (spring.graphql.http.path == SPRING_GRAPHQL_HTTP_PATH == spring.graphql.http-path).
//
//   detectEndpoint(files, endpointRules) -> { path, source, key, file, contextPath, tryTrailingSlash, notes }
//     files: [{ path, text }]  (the config files found by the scanner)
//     source: "application.yml" (the file name that gave the path) or "default"

const CONTEXT_KEYS = ['server.servlet.context-path', 'server.context-path'];

const normaliseKey = (key) => String(key).toLowerCase().replace(/[^a-z0-9]/g, '');

function cleanValue(raw) {
  let v = String(raw).trim();
  // A trailing comment on an unquoted value.
  if (!/^["']/.test(v)) v = v.replace(/\s+#.*$/, '');
  const q = /^(["'])(.*)\1/.exec(v);
  if (q) v = q[2];
  return v.trim();
}

// Flattens YAML into [{key, value, doc}] with dotted keys. Lists and block scalars are skipped.
function readYaml(text) {
  const entries = [];
  let doc = 0;
  const stack = []; // {indent, key}
  for (const rawLine of String(text).replace(/\r\n?/g, '\n').split('\n')) {
    if (/^---\s*$/.test(rawLine)) { doc += 1; stack.length = 0; continue; }
    if (/^\s*(#.*)?$/.test(rawLine)) continue;
    const m = /^(\s*)([^\s:#-][^:#]*?|"[^"]*"|'[^']*')\s*:(?:\s+(.*))?$/.exec(rawLine);
    if (!m) continue;
    const indent = m[1].replace(/\t/g, '  ').length;
    while (stack.length && stack[stack.length - 1].indent >= indent) stack.pop();
    const key = m[2].replace(/^["']|["']$/g, '').trim();
    const rest = m[3] === undefined ? '' : m[3];
    const full = [...stack.map((s) => s.key), key].join('.');
    if (rest.trim() === '' || /^#/.test(rest.trim())) { stack.push({ indent, key }); continue; }
    if (/^[|>][+-]?\s*$/.test(rest.trim())) continue;
    entries.push({ key: full, value: cleanValue(rest), doc });
  }
  return entries;
}

function readProperties(text) {
  const entries = [];
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    let line = lines[i];
    while (/\\$/.test(line) && i + 1 < lines.length) { i += 1; line = line.slice(0, -1) + lines[i].trim(); }
    if (/^\s*[#!]/.test(line) || line.trim() === '') continue;
    const m = /^\s*([^=:\s]+)\s*[=:]\s*(.*)$/.exec(line);
    if (m) entries.push({ key: m[1], value: cleanValue(m[2]), doc: 0 });
  }
  return entries;
}

function globToRegExp(pattern) {
  return new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`, 'i');
}

function placeholderDefault(value) {
  const m = /^\$\{[^:}]+:([^}]*)\}$/.exec(value);
  if (m) return m[1];
  return /\$\{/.test(value) ? null : value;
}

function normalisePath(value) {
  const v = String(value || '').trim();
  if (!v || /\s/.test(v) || /^[a-z]+:\/\//i.test(v) || v.includes('..')) return '';
  return v.startsWith('/') ? v : `/${v}`;
}

function detectEndpoint(files, endpointRules) {
  const rules = endpointRules && typeof endpointRules === 'object' ? endpointRules : {};
  const defaultPath = normalisePath(rules.defaultPath) || '/graphql';
  const keys = Array.isArray(rules.propertyKeys) ? rules.propertyKeys : [];
  const patterns = (Array.isArray(rules.propertyFiles) ? rules.propertyFiles : []).map(globToRegExp);
  const out = { path: defaultPath, source: 'default', key: '', file: '', contextPath: '', tryTrailingSlash: rules.tryTrailingSlash !== false, notes: [] };
  const candidates = [];
  for (const file of Array.isArray(files) ? files : []) {
    if (!file || typeof file.path !== 'string' || typeof file.text !== 'string') continue;
    const base = file.path.replace(/\\/g, '/').split('/').pop();
    const order = patterns.findIndex((re) => re.test(base));
    if (order !== -1) candidates.push({ file, base, order });
  }
  // Rule order first (application.yml before application-*.yml), then shallower folders first.
  candidates.sort((a, b) => a.order - b.order || a.file.path.split('/').length - b.file.path.split('/').length || a.file.path.localeCompare(b.file.path));
  const wanted = keys.map((k) => ({ key: k, norm: normaliseKey(k) }));
  for (const { file, base } of candidates) {
    let entries;
    try { entries = /\.ya?ml$/i.test(base) ? readYaml(file.text) : readProperties(file.text); } catch { out.notes.push(`${file.path} could not be read.`); continue; }
    const norm = entries.map((e) => ({ ...e, norm: normaliseKey(e.key) }));
    if (!out.contextPath) {
      const ctx = norm.find((e) => CONTEXT_KEYS.some((k) => normaliseKey(k) === e.norm));
      const value = ctx ? placeholderDefault(ctx.value) : null;
      if (value) out.contextPath = normalisePath(value).replace(/\/$/, '');
    }
    if (out.source !== 'default') continue;
    for (const want of wanted) {
      // Entries from the first YAML document come first; later documents are profiles.
      const hit = norm.filter((e) => e.norm === want.norm).sort((a, b) => a.doc - b.doc)[0];
      if (!hit) continue;
      const value = placeholderDefault(hit.value);
      if (value === null) { out.notes.push(`${want.key} in ${file.path} is set from an environment variable (Data unavailable).`); continue; }
      const path = normalisePath(value);
      if (!path) { out.notes.push(`${want.key} in ${file.path} is not a usable path.`); continue; }
      out.path = path; out.source = base; out.key = want.key; out.file = file.path;
      break;
    }
  }
  return out;
}

module.exports = { detectEndpoint, readYaml, readProperties, normaliseKey };
