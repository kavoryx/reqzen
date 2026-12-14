// Suggested fixes for the checks a written text can fix (summary, description, parameter descriptions). Suggestions are only ever
// proposals: they carry aiGenerated: true until the user accepts them in the app, the app never applies one by itself, and a suggestion
// changes nothing but the overlay in edits.js. The factual template needs no model and uses only what the operation already says.
// The model prompt carries redacted facts, and the model's answer is checked: only offered parameter names, text only, bounded length.
const docAgent = require('../docAgent');
const redaction = require('../redaction');
const { view } = require('./rules');
const { scoreOperation } = require('./score');
const { applyEdits } = require('./edits');

const words = (name) => String(name).replace(/\[\]/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
const sentence = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);


const VERB = { GET: 'Gets', POST: 'Creates', PUT: 'Replaces', PATCH: 'Updates', DELETE: 'Deletes', HEAD: 'Checks', OPTIONS: 'Describes' };
/** A plain summary from the method and the last words of the path only, for an operation whose summary says too little. */
function derivedSummary(v) {
  const segments = v.path.split('/').filter((x) => x && !/^v\d+$/i.test(x));
  const last = segments.at(-1) || '';
  const param = /^\{(.*)\}$/.exec(last);
  const resource = words(param ? segments.at(-2) || 'item' : last || 'resource');
  const verb = VERB[v.method] || 'Accesses';
  if (param) return `${verb} one ${resource.replace(/s$/, '')} by ${words(param[1])}.`;
  return `${verb} ${resource}.`;
}

/** A description built only from the operation's own facts. */
function templateFor(op) {
  const v = view(op);
  const f = docAgent.facts(op);
  const edit = {};
  const shortSummary = words(v.summary).split(' ').filter(Boolean).length < 3;
  const base = shortSummary ? derivedSummary(v) : v.summary;
  if (shortSummary && base !== v.summary) edit.summary = base.slice(0, 200);
  const parts = [sentence(v.description && v.description !== v.summary ? v.description : base)];
  const by = (where) => f.parameters.filter((p) => p.in === where);
  const list = (items) => items.map((p) => `${p.name} (${p.type}${p.required ? ', required' : ', optional'})`).join(', ');
  if (by('path').length) parts.push(`Path parameters: ${list(by('path'))}.`);
  if (by('query').length) parts.push(`Query parameters: ${list(by('query'))}.`);
  if (f.bodyType) parts.push(`The request body is a ${f.bodyType}.`);
  if (f.returnType) parts.push(`Returns ${f.returnType}.`);
  if (f.deprecated) parts.push('This operation is deprecated.');
  const description = parts.join(' ').slice(0, 1200);
  // A description that already says enough (and is not the summary again) is left alone.
  const enough = v.description.length >= 80 && v.description !== v.summary;
  if (!enough && description !== v.description && description.length > v.description.length) edit.description = description;
  const params = {};
  for (const p of v.params) {
    if (typeof p.description === 'string' && p.description.trim()) continue;
    const place = p.in === 'path' ? 'in the path' : p.in === 'header' ? 'as a header' : p.in === 'cookie' ? 'as a cookie' : 'in the query';
    const type = (p.schema && p.schema.type) || p.type || 'string';
    params[p.name] = `The ${words(p.name)}, passed ${place} (${type}${p.required || p.in === 'path' ? ', required' : ', optional'}).`;
  }
  if (Object.keys(params).length) edit.parameters = params;
  return edit;
}

function modelPrompt(op) {
  const f = docAgent.facts(op);
  const names = view(op).params.map((p) => p.name);
  return {
    system: [docAgent.RULES, 'You improve API documentation so an AI agent can use the operation safely.',
      'Reply with JSON only: {"summary":"short action and resource","description":"two to four sentences","parameters":{"<name>":"one sentence"}}.',
      `Describe only these parameters: ${names.join(', ') || '(none)'}. Do not invent behaviour, limits, permissions, responses or side effects.`].join(' '),
    user: redaction.redactForModel(docAgent.factLines(f).join('\n')),
  };
}

function looseJson(raw) {
  if (typeof raw !== 'string') return null;
  const first = raw.indexOf('{');
  const last = raw.lastIndexOf('}');
  if (first < 0 || last <= first) return null;
  try { const v = JSON.parse(raw.slice(first, last + 1)); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}

/** The usable part of a model answer. Anything unexpected is dropped; an empty result means the model gave nothing usable. */
function parseModel(raw, op) {
  const data = looseJson(raw);
  if (!data) return {};
  const offered = new Set(view(op).params.map((p) => p.name));
  const out = {};
  if (typeof data.summary === 'string' && data.summary.trim().length >= 8) out.summary = data.summary.trim().slice(0, 200);
  if (typeof data.description === 'string' && data.description.trim().length >= 20) out.description = data.description.trim().slice(0, 1200);
  if (data.parameters && typeof data.parameters === 'object' && !Array.isArray(data.parameters)) {
    const params = {};
    for (const [name, text] of Object.entries(data.parameters)) if (offered.has(name) && typeof text === 'string' && text.trim().length >= 6) params[name] = text.trim().slice(0, 300);
    if (Object.keys(params).length) out.parameters = params;
  }
  return out;
}

const field = (name, before, after) => ({ field: name, before, after });
/** What a suggestion would change, field by field, and as plain "- / +" lines for a diff view. */
function diffFor(op, edit) {
  const v = view(op);
  const changes = [];
  if (edit.summary !== undefined && edit.summary !== v.summary) changes.push(field('summary', v.summary, edit.summary));
  if (edit.description !== undefined && edit.description !== v.description) changes.push(field('description', v.description, edit.description));
  for (const [name, text] of Object.entries(edit.parameters || {})) {
    const p = v.params.find((q) => q.name === name);
    if (p) changes.push(field(`parameter ${name}`, typeof p.description === 'string' ? p.description : '', text));
  }
  const lines = changes.flatMap((c) => [`@@ ${c.field}`, ...(c.before ? [`- ${c.before}`] : []), `+ ${c.after}`]);
  return { changes, text: lines.join('\n') };
}

/**
 * One suggestion for one operation: { revisionId, origin, aiGenerated, edit, changes, diff, before, after } or null when there is nothing
 * to improve. `chat(system, user)` is optional; without it, or when it fails or answers nothing usable, the factual template is used.
 */
async function suggestFor(op, { chat = null } = {}) {
  let edit = null;
  let origin = 'template';
  if (typeof chat === 'function') {
    try {
      const prompt = modelPrompt(op);
      const parsed = parseModel(await chat(prompt.system, prompt.user), op);
      if (parsed.summary || parsed.description || parsed.parameters) { edit = parsed; origin = 'ai'; }
    } catch { /* the template below is used instead */ }
  }
  if (!edit) edit = templateFor(op);
  const diff = diffFor(op, edit);
  if (diff.changes.length === 0) return null;
  const before = scoreOperation(op).score;
  const after = scoreOperation(applyEdits(op, edit)).score;
  return { revisionId: view(op).id, method: view(op).method, path: view(op).path, origin, aiGenerated: origin === 'ai', edit: { ...edit, origin }, changes: diff.changes, diff: diff.text, scoreBefore: before, scoreAfter: after };
}

module.exports = { templateFor, modelPrompt, parseModel, diffFor, suggestFor };
