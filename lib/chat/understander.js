// Understander (step S33, doc 07 section 4): turns a user's message into goals and entities. Regex first; a model may only label.
//
// extractEntities(text) finds ids, key=value pairs, JSON blocks, quoted names, environments and versions without a model.
// splitGoals(text)      splits "do A then B" into goals (at most 8).
// understand(text, {chat}) -> { goals, entities, source }; the model's answer is checked against a strict whitelist or ignored.

const MAX_GOALS = 8;
const MAX_ENTITIES = 50;
const MAX_TEXT = 4000;
const ENTITY_KINDS = Object.freeze(['id', 'uuid', 'pair', 'json', 'name', 'environment', 'version']);
const GOAL_SPLIT = /\s*(?:;|,?\s+and then\s+|,?\s+then\s+|,?\s+after that\s+|,?\s+followed by\s+|\.\s+(?=[A-Z]))\s*/i;
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const ENV = /\b(?:in|on|against|for|to)\s+(?:the\s+)?([a-z][a-z0-9-]{1,30})\s+(?:env(?:ironment)?|stage)\b|\b(?:env(?:ironment)?)\s*[:=]?\s*([a-z][a-z0-9-]{1,30})\b/gi;
const VERSION = /\b(?:v|version\s+)(\d+(?:\.\d+){0,2})\b/gi;

function extractEntities(input) {
  const text = String(input || '').slice(0, MAX_TEXT);
  const found = [];
  const add = (kind, value, extra) => { if (found.length < MAX_ENTITIES) found.push({ kind, value, ...extra }); };
  const taken = [];
  const claim = (start, end) => taken.push([start, end]);
  const free = (start, end) => !taken.some(([a, b]) => start < b && end > a);

  for (const block of jsonBlocks(text)) { add('json', block.value); claim(block.start, block.end); }
  for (const m of text.matchAll(UUID)) if (free(m.index, m.index + m[0].length)) { add('uuid', m[0].toLowerCase()); claim(m.index, m.index + m[0].length); }
  for (const m of text.matchAll(/\b([A-Za-z_][A-Za-z0-9_.-]{0,60})\s*[=:]\s*("[^"\n]{0,200}"|'[^'\n]{0,200}'|[^\s,;{}"']{1,200})/g)) {
    if (!free(m.index, m.index + m[0].length) || /^(?:https?|env|environment)$/i.test(m[1])) continue;
    add('pair', unquote(m[2]), { name: m[1] });
    claim(m.index, m.index + m[0].length);
  }
  for (const m of text.matchAll(/(?<![A-Za-z0-9])"([^"\n]{1,120})"|(?<![A-Za-z0-9])'([^'\n]{1,120})'/g)) {
    if (free(m.index, m.index + m[0].length)) { add('name', m[1] || m[2]); claim(m.index, m.index + m[0].length); }
  }
  for (const m of text.matchAll(/(?:\b(?:id|order|customer|item|user|account)\s*#?\s*)(\d{1,18})\b|#(\d{1,18})\b/gi)) {
    if (free(m.index, m.index + m[0].length)) add('id', m[1] || m[2]);
  }
  for (const m of text.matchAll(ENV)) add('environment', (m[1] || m[2]).toLowerCase());
  for (const m of text.matchAll(VERSION)) add('version', m[1]);
  return found;
}

/** Balanced {...} blocks that parse as JSON. A block that does not parse is ignored, never repaired. */
function jsonBlocks(text) {
  const blocks = [];
  let i = 0;
  while (i < text.length && blocks.length < 10) {
    const open = text.indexOf('{', i);
    if (open === -1) break;
    let depth = 0, inString = false, escaped = false, end = -1;
    for (let j = open; j < text.length && j - open < 2000; j += 1) {
      const c = text[j];
      if (inString) { if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') inString = false; continue; }
      if (c === '"') inString = true;
      else if (c === '{') depth += 1;
      else if (c === '}') { depth -= 1; if (depth === 0) { end = j + 1; break; } }
    }
    if (end === -1) { i = open + 1; continue; }
    try {
      const value = JSON.parse(text.slice(open, end));
      if (value && typeof value === 'object') { blocks.push({ value, start: open, end }); i = end; continue; }
    } catch { /* not JSON */ }
    i = open + 1;
  }
  return blocks;
}

const unquote = (v) => ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")) ? v.slice(1, -1) : v);

function splitGoals(input) {
  const text = String(input || '').slice(0, MAX_TEXT).trim();
  if (text === '') return [];
  // Never split inside a JSON block or a quoted string.
  const guards = [];
  const masked = text.replace(/\{[^{}]*\}|"[^"\n]*"|'[^'\n]*'/g, (m) => { guards.push(m); return `\u0001${guards.length - 1}\u0001`; });
  const parts = masked.split(GOAL_SPLIT).map((p) => p.replace(/\u0001(\d+)\u0001/g, (_, n) => guards[Number(n)]).trim()).filter((p) => p.length > 1);
  return parts.slice(0, MAX_GOALS).map((p, index) => ({ id: `g${index + 1}`, text: p.replace(/[.\s]+$/, '').slice(0, 500) }));
}

function validateUnderstanding(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if (!Array.isArray(value.goals) || value.goals.length === 0 || value.goals.length > MAX_GOALS) return null;
  const goals = [];
  for (const g of value.goals) {
    const text = typeof g === 'string' ? g : g && typeof g === 'object' ? g.text : undefined;
    if (typeof text !== 'string' || text.trim() === '' || text.length > 500) return null;
    goals.push({ id: `g${goals.length + 1}`, text: text.trim() });
  }
  const entities = [];
  for (const e of Array.isArray(value.entities) ? value.entities.slice(0, MAX_ENTITIES) : []) {
    if (e && typeof e === 'object' && ENTITY_KINDS.includes(e.kind) && ['string', 'number'].includes(typeof e.value)) entities.push({ kind: e.kind, value: e.value });
  }
  return { goals, entities };
}

/**
 * understand(text, {chat}) -> { goals, entities, source }.
 * The regex goals are the default. A model's goals are used only when they pass validateUnderstanding, and only
 * when the regex found a single goal (a model that merges or invents steps is not trusted over an explicit "then").
 * Entities from the regex are always kept; model entities are added only if their value appears in the user's text.
 */
async function understand(text, { chat = null } = {}) {
  const goals = splitGoals(text);
  const entities = extractEntities(text);
  const base = { goals, entities, source: 'rules' };
  if (!chat || goals.length === 0) return base;
  try {
    const answer = validateUnderstanding(await chat('Split the request into goals and list the entities. Reply as JSON {"goals":[string],"entities":[{"kind","value"}]}.', String(text).slice(0, MAX_TEXT)));
    if (!answer) return base;
    const grounded = answer.entities.filter((e) => String(text).includes(String(e.value)) && !entities.some((x) => String(x.value) === String(e.value)));
    return { goals: goals.length === 1 ? answer.goals : goals, entities: [...entities, ...grounded].slice(0, MAX_ENTITIES), source: 'model' };
  } catch { return base; }
}

module.exports = { ENTITY_KINDS, MAX_GOALS, extractEntities, splitGoals, validateUnderstanding, understand };
