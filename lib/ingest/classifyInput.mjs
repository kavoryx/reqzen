// Input classifier for the Home "Ask bar" and the whole-window drop (step S40, doc 09 section 3).
//
//   classifyInput({ text, name?, size? }) -> { kind, confidence, preview, alternatives[], ambiguous, warnings[], reasons[] }
//
// kind is one of: project-folder, repo-url, openapi, graphql-sdl, postman, insomnia, bruno, har, curl, text.
// Pure and synchronous: it only reads the string it is given. It never fetches a URL, never reads the disk and never runs anything.
// Everything pasted or dropped is untrusted: the text is capped, only the first part is sniffed with plain (non-backtracking) checks,
// JSON is parsed only when it is small and not deeply nested, and secrets are masked in the preview. Unknown input is "text", which the
// Home screen sends to the chat agent. When two kinds score close together the result is marked ambiguous so the page can ask.

export const KINDS = Object.freeze(['project-folder', 'repo-url', 'openapi', 'graphql-sdl', 'postman', 'insomnia', 'bruno', 'har', 'curl', 'text']);
export const LIMITS = Object.freeze({ maxBytes: 2 * 1024 * 1024, sniffChars: 65536, maxDepth: 64, previewLines: 6, previewChars: 160 });
const AMBIGUOUS_GAP = 0.15;

const clip = (s, n = LIMITS.previewChars) => { const t = String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g, ' ').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const MASK = '••••';
// Secrets that commonly sit in a pasted curl command or a request export. Plain, bounded patterns.
function mask(text) {
  return String(text)
    .replace(/(authorization|x-api-key|api[-_]?key|token|password|secret)(["']?\s*[:=]\s*["']?)(?:bearer\s+|basic\s+)?[^\s"',;}]{4,}/gi, `$1$2${MASK}`)
    .replace(/\b(bearer|basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, `$1 ${MASK}`)
    .replace(/(\s(?:-u|--user)\s+)\S+/g, `$1${MASK}`)
    .replace(/(\/\/)([^/\s:@]+):([^@\s/]+)@/g, `$1$2:${MASK}@`);
}

const result = (kind, confidence, preview, extra = {}) => ({ kind, confidence, preview, alternatives: [], ambiguous: false, warnings: [], reasons: [], ...extra });
const textResult = (why, warnings = []) => result('text', 0.5, { title: 'Plain text', lines: [] }, { reasons: [why], warnings });

// --- JSON handling with a depth guard ------------------------------------------------------------------------------------------
function jsonDepthOk(text, max) {
  let depth = 0; let inString = false; let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (inString) { if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') inString = false; continue; }
    if (c === '"') inString = true;
    else if (c === '{' || c === '[') { depth += 1; if (depth > max) return false; }
    else if (c === '}' || c === ']') depth -= 1;
  }
  return true;
}
function parseJson(text) {
  const t = text.trim();
  if (!(t.startsWith('{') || t.startsWith('['))) return { ok: false };
  if (t.length > LIMITS.maxBytes) return { ok: false, warning: 'This is too large to inspect here.' };
  if (!jsonDepthOk(t, LIMITS.maxDepth)) return { ok: false, warning: 'This is nested too deeply to inspect safely.' };
  try { return { ok: true, value: JSON.parse(t) }; } catch { return { ok: false }; }
}
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const count = (v) => (Array.isArray(v) ? v.length : isObject(v) ? Object.keys(v).length : 0);

function classifyJson(value, name) {
  if (!isObject(value)) return null;
  if (typeof value.openapi === 'string' || typeof value.swagger === 'string') {
    const paths = count(value.paths);
    const info = isObject(value.info) ? clip(`${value.info.title || ''} ${value.info.version || ''}`) : '';
    return result('openapi', 0.98, { title: `OpenAPI ${clip(value.openapi || value.swagger, 12)} document`, lines: [info, `${paths} path${paths === 1 ? '' : 's'}`].filter(Boolean) }, { reasons: ['has an "openapi" or "swagger" version'] });
  }
  if (isObject(value.log) && Array.isArray(value.log.entries)) {
    const entries = value.log.entries;
    const hosts = new Set(); for (const e of entries.slice(0, 200)) { try { hosts.add(new URL(e.request.url).host); } catch { /* skip */ } }
    return result('har', 0.98, { title: 'HAR capture', lines: [`${entries.length} recorded request${entries.length === 1 ? '' : 's'}`, hosts.size ? `Hosts: ${[...hosts].slice(0, 4).join(', ')}` : ''].filter(Boolean) }, { reasons: ['has log.entries'], warnings: ['A capture can contain cookies and tokens; they are masked here and kept out of previews.'] });
  }
  const info = isObject(value.info) ? value.info : null;
  if (info && (typeof info._postman_id === 'string' || (typeof info.schema === 'string' && /getpostman\.com/.test(info.schema)))) {
    return result('postman', 0.98, { title: `Postman collection: ${clip(info.name || 'untitled', 80)}`, lines: [`${count(value.item)} top-level item${count(value.item) === 1 ? '' : 's'}`] }, { reasons: ['has info._postman_id or a Postman schema'] });
  }
  if (value._type === 'export' || (Array.isArray(value.resources) && value.resources.some((r) => isObject(r) && typeof r._type === 'string'))) {
    const requests = Array.isArray(value.resources) ? value.resources.filter((r) => isObject(r) && r._type === 'request').length : 0;
    return result('insomnia', 0.95, { title: 'Insomnia export', lines: [`${requests} request${requests === 1 ? '' : 's'}`] }, { reasons: ['has Insomnia resources'] });
  }
  if (Array.isArray(value.items) && value.items.some((i) => isObject(i) && typeof i.type === 'string' && /http|folder/.test(i.type)) && typeof value.name === 'string') {
    return result('bruno', 0.7, { title: `Bruno collection: ${clip(value.name, 80)}`, lines: [`${value.items.length} item${value.items.length === 1 ? '' : 's'}`] }, { reasons: ['has Bruno-style items'] });
  }
  if (name && /\.har$/i.test(name) && isObject(value.log)) return result('har', 0.6, { title: 'HAR capture', lines: [] }, { reasons: ['file name ends in .har'] });
  return null;
}

// --- text detectors -----------------------------------------------------------------------------------------------------------
function curlResult(text) {
  const flat = text.replace(/\\\r?\n/g, ' ').trim();
  const method = (/(?:^|\s)(?:-X|--request)\s+([A-Za-z]+)/.exec(flat) || [])[1];
  const url = (/(https?:\/\/[^\s'"<>]+)/i.exec(flat) || [])[1] || '';
  const hasBody = /(?:^|\s)(?:-d|--data(?:-raw|-binary|-urlencode)?|--json|-F|--form)\s/.test(flat);
  const verb = (method || (hasBody ? 'POST' : 'GET')).toUpperCase();
  const lines = [`${verb} ${mask(url) || '(no URL found)'}`];
  const headers = [...flat.matchAll(/(?:^|\s)(?:-H|--header)\s+(?:'([^']*)'|"([^"]*)")/g)].length;
  if (headers) lines.push(`${headers} header${headers === 1 ? '' : 's'} (secret values hidden)`);
  if (hasBody) lines.push('Has a request body');
  return result('curl', url ? 0.97 : 0.8, { title: 'curl command', lines }, { reasons: ['starts with curl'], warnings: url ? [] : ['No http(s) address was found in the command.'] });
}

const REPO_HOST = /^https?:\/\/(?:www\.)?(github\.com|gitlab\.com|bitbucket\.org|dev\.azure\.com|codeberg\.org)\/([^\s/]+)\/([^\s/]+?)(?:\.git)?\/?(?:[?#].*)?$/i;
const SSH_REPO = /^(?:git@|ssh:\/\/git@)([\w.-]+)[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?$/i;
const SHORTHAND = /^[A-Za-z0-9][\w.-]{0,38}\/[A-Za-z0-9][\w.-]{0,99}$/;
const ABS_PATH = /^(?:\/(?!\/)[^\s]*|~\/[^\s]*|[A-Za-z]:[\\/][^\r\n]*|\\\\[^\\\s]+\\[^\r\n]*)$/;

function singleLine(text) { const t = text.trim(); return t && !/[\r\n]/.test(t) ? t : ''; }

function classifySingleLine(line) {
  const repo = REPO_HOST.exec(line) || SSH_REPO.exec(line);
  if (repo) {
    const host = REPO_HOST.test(line) ? repo[1] : repo[1];
    return result('repo-url', 0.93, { title: 'Git repository', lines: [`${host}: ${repo[2]}/${repo[3]}`] }, { reasons: ['a Git hosting address'] });
  }
  if (/^https?:\/\/\S+$/i.test(line)) {
    return result('text', 0.45, { title: 'Web address', lines: [mask(clip(line, 120))] }, { reasons: ['a web address that is not a known Git host'], alternatives: [{ kind: 'repo-url', confidence: 0.3 }], warnings: ['Nothing is fetched from this address.'] });
  }
  if (ABS_PATH.test(line)) {
    const file = /\.[A-Za-z0-9]{1,6}$/.test(line.replace(/[\\/]+$/, ''));
    if (file) return result('text', 0.4, { title: 'File path', lines: [clip(line, 120)] }, { reasons: ['a path to a file; drop the file itself to inspect it'], alternatives: [{ kind: 'project-folder', confidence: 0.3 }] });
    return result('project-folder', 0.78, { title: 'Project folder', lines: [clip(line, 120)] }, { reasons: ['an absolute folder path'] });
  }
  if (SHORTHAND.test(line) && !/\s/.test(line)) {
    return result('repo-url', 0.55, { title: 'GitHub repository?', lines: [`github.com/${line}`] }, { reasons: ['looks like owner/name'], alternatives: [{ kind: 'text', confidence: 0.45 }] });
  }
  return null;
}

function graphqlResult(text) {
  const head = text.slice(0, LIMITS.sniffChars);
  const root = /(^|\n)\s*(?:extend\s+)?type\s+(Query|Mutation|Subscription)\b/.test(head) || /(^|\n)\s*schema\s*\{[^}]*\b(query|mutation)\s*:/.test(head);
  const types = (head.match(/(^|\n)\s*(?:extend\s+)?(?:type|input|enum|interface|union|scalar)\s+[A-Za-z_]/g) || []).length;
  if (root && types > 0) {
    const ops = (head.match(/(^|\n)\s*(?:extend\s+)?type\s+(?:Query|Mutation|Subscription)\b/g) || []).length;
    return result('graphql-sdl', 0.92, { title: 'GraphQL schema (SDL)', lines: [`${types} type definition${types === 1 ? '' : 's'}`, `${ops} root type${ops === 1 ? '' : 's'}`] }, { reasons: ['defines Query, Mutation or Subscription'] });
  }
  if (types >= 2 && /\{[^}]*:\s*[A-Za-z\[!]/.test(head) && !/[;=]\s*$/m.test(head.split('\n')[0] || '')) {
    return result('graphql-sdl', 0.6, { title: 'GraphQL schema (SDL)?', lines: [`${types} type definitions, no Query type`] }, { reasons: ['type definitions without a root type'], alternatives: [{ kind: 'text', confidence: 0.4 }] });
  }
  return null;
}

function yamlResult(text, name) {
  const head = text.slice(0, LIMITS.sniffChars);
  if (/(^|\n)\s*(?:openapi|swagger)\s*:\s*['"]?[23]/.test(head)) {
    const paths = (head.match(/(^|\n)  ['"]?\/[^\n:]*['"]?\s*:/g) || []).length;
    return result('openapi', 0.95, { title: 'OpenAPI document (YAML)', lines: paths ? [`about ${paths} path${paths === 1 ? '' : 's'}`] : [] }, { reasons: ['has an "openapi" or "swagger" version'] });
  }
  if (/(^|\n)\s*_type\s*:\s*export\b/.test(head)) return result('insomnia', 0.9, { title: 'Insomnia export (YAML)', lines: [] }, { reasons: ['has _type: export'] });
  if (/^\s*meta\s*\{/.test(head) && /(^|\n)\s*(get|post|put|patch|delete)\s*\{/.test(head)) return result('bruno', 0.92, { title: 'Bruno request', lines: [] }, { reasons: ['Bruno .bru layout'] });
  if (name && /\.bru$/i.test(name)) return result('bruno', 0.6, { title: 'Bruno file', lines: [] }, { reasons: ['file name ends in .bru'] });
  return null;
}

export function classifyInput(input = {}) {
  const raw = typeof input === 'string' ? input : input && typeof input.text === 'string' ? input.text : '';
  const name = input && typeof input === 'object' && typeof input.name === 'string' ? input.name.slice(0, 260) : '';
  const size = input && typeof input === 'object' && Number.isFinite(input.size) ? input.size : raw.length;
  const warnings = [];
  if (!raw.trim()) return { ...textResult('empty'), confidence: 0, reasons: ['nothing was entered'] };
  if (size > LIMITS.maxBytes || raw.length > LIMITS.maxBytes) {
    return { ...textResult('too large', [`This is larger than ${Math.round(LIMITS.maxBytes / 1048576)} MB, so it is not inspected. Open it with the matching import instead.`]), preview: { title: 'Large input', lines: [] } };
  }
  const text = raw.length > LIMITS.maxBytes ? raw.slice(0, LIMITS.maxBytes) : raw;
  const trimmed = text.trim();

  const candidates = [];
  const add = (r) => { if (r) candidates.push(r); };

  if (/^curl(?:\.exe)?\s/i.test(trimmed)) add(curlResult(trimmed));
  const line = singleLine(trimmed);
  if (line) add(classifySingleLine(line));

  const parsed = parseJson(trimmed);
  if (parsed.warning) warnings.push(parsed.warning);
  if (parsed.ok) add(classifyJson(parsed.value, name));
  if (!parsed.ok || candidates.length === 0) { add(yamlResult(trimmed, name)); add(graphqlResult(trimmed)); }
  if (/\.(graphqls?|gql)$/i.test(name) && !candidates.some((c) => c.kind === 'graphql-sdl')) add(result('graphql-sdl', 0.55, { title: 'GraphQL file', lines: [] }, { reasons: ['file name ends in .graphql'], alternatives: [{ kind: 'text', confidence: 0.4 }] }));

  if (candidates.length === 0) {
    const fallback = textResult('no known format matched', warnings);
    if (trimmed.length > 200) fallback.preview = { title: 'Plain text', lines: [clip(mask(trimmed), LIMITS.previewChars)] };
    return fallback;
  }
  candidates.sort((a, b) => b.confidence - a.confidence);
  const top = candidates[0];
  const others = [...top.alternatives, ...candidates.slice(1).map((c) => ({ kind: c.kind, confidence: c.confidence }))].filter((a) => a.kind !== top.kind);
  const seen = new Set();
  top.alternatives = others.filter((a) => (seen.has(a.kind) ? false : seen.add(a.kind)));
  top.warnings = [...new Set([...top.warnings, ...warnings])];
  top.preview = { title: top.preview.title, lines: top.preview.lines.slice(0, LIMITS.previewLines).map((l) => clip(mask(l))) };
  top.ambiguous = top.alternatives.some((a) => top.confidence - a.confidence < AMBIGUOUS_GAP) || top.confidence < 0.6 && top.kind !== 'text';
  return top;
}
