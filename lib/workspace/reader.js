// Reads a workspace folder into a bundle (step S67). A damaged or unexpected file never stops the rest from loading:
// it is skipped, named in `problems` with a plain reason, and everything else is still read. Nothing is executed, symbolic links
// are not followed, files over 2 MB are skipped, and at most 5,000 files are read.
const fs = require('node:fs');
const path = require('node:path');
const { SCHEMA, KINDS, MAX_FILE_BYTES, MAX_FILES } = require('./format');
const ignore = require('./ignore');
const environments = require('../environments');
const customRequests = require('../customRequests');
const library = require('../library');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : null);

function loadJson(abs, rel, problems) {
  let stat;
  try { stat = fs.lstatSync(abs); } catch { return null; }
  if (stat.isSymbolicLink() || !stat.isFile()) { problems.push({ file: rel, message: 'Skipped: not a regular file.' }); return null; }
  if (stat.size > MAX_FILE_BYTES) { problems.push({ file: rel, message: 'Skipped: larger than 2 MB.' }); return null; }
  try { return JSON.parse(fs.readFileSync(abs, 'utf8')); } catch (error) { problems.push({ file: rel, message: `Skipped: not valid JSON (${String(error.message).slice(0, 80)}).` }); return null; }
}

function checkEnvironment(data, rel, problems) {
  const checked = environments.validate(data, [], data.id);
  if (typeof data.id !== 'string' || !data.id) problems.push({ file: rel, message: 'Skipped: the environment has no id.' });
  else if (checked.problems.length) problems.push({ file: rel, message: `Skipped: ${checked.problems[0]}` });
  else {
    const variables = isObject(data.variables) ? Object.fromEntries(Object.entries(data.variables).filter(([k, v]) => typeof v === 'string' && v.length <= 500 && /^[A-Za-z][A-Za-z0-9_.-]{0,39}$/.test(k))) : {};
    return { id: data.id, ...checked.value, variables };
  }
  return null;
}

function checkRequest(data, rel, folder, problems) {
  if (data.type === 'api') {
    const checked = library.sanitizeItem(data.item);
    if (!checked) { problems.push({ file: rel, message: 'Skipped: the saved API is not valid.' }); return null; }
    // The api id is worked out again by the app's own library (lib/apiId.js); shared files do not carry it.
    const { apiId, ...item } = checked;
    return { folder, kind: 'api', collectionId: typeof data.collectionId === 'string' ? data.collectionId : null, item };
  }
  if (typeof data.id !== 'string' || !data.id) { problems.push({ file: rel, message: 'Skipped: the request has no id.' }); return null; }
  if (data.type !== 'custom') { problems.push({ file: rel, message: 'Skipped: the request type is not known.' }); return null; }
  const checked = customRequests.validate(data);
  if (checked.problems.length) { problems.push({ file: rel, message: `Skipped: ${checked.problems[0]}` }); return null; }
  return { folder, kind: 'custom', id: data.id, ...checked.value };
}

function checkFlow(data, rel, problems) {
  const ok = typeof data.id === 'string' && str(data.name, 80) && Array.isArray(data.steps) && data.steps.length >= 1 && data.steps.length <= 12 && Array.isArray(data.parameters);
  if (!ok) { problems.push({ file: rel, message: 'Skipped: the flow is incomplete.' }); return null; }
  const { schema, kind, ...flow } = data;
  return flow;
}

function checkOverride(data, rel, problems) {
  const edits = isObject(data.edits) ? Object.entries(data.edits).filter(([k, v]) => /^[A-Za-z][A-Za-z0-9_.-]{0,80}$/.test(k) && isObject(v) && 'value' in v) : [];
  if (typeof data.identity !== 'string' || !data.identity || !edits.length) { problems.push({ file: rel, message: 'Skipped: the override has no operation or no edits.' }); return null; }
  return { identity: data.identity, operationId: typeof data.operationId === 'string' ? data.operationId : '', edits: Object.fromEntries(edits.map(([k, v]) => [k, { value: v.value, base: 'base' in v ? v.base : null }])) };
}

function readDir(dir, rel) {
  try { return fs.readdirSync(path.join(dir, rel), { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)); } catch { return []; }
}

function read(dir) {
  const root = path.resolve(dir);
  const problems = [];
  let rootStat;
  try { rootStat = fs.lstatSync(root); } catch { return { ok: false, problems: [{ file: '', message: 'That folder does not exist.' }] }; }
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return { ok: false, problems: [{ file: '', message: 'That is not a folder.' }] };
  const workspace = loadJson(path.join(root, 'workspace.json'), 'workspace.json', problems);
  if (!isObject(workspace) || workspace.kind !== KINDS.workspace) return { ok: false, problems: [...problems, { file: 'workspace.json', message: 'This folder is not a Reqzen workspace (workspace.json is missing or not one).' }] };
  if (!Number.isInteger(workspace.schema) || workspace.schema > SCHEMA) return { ok: false, problems: [{ file: 'workspace.json', message: `This workspace was made by a newer version of the app (format ${workspace.schema}). Update the app to open it.` }] };
  let ignoreText = ignore.DEFAULT_IGNORE;
  try { ignoreText = fs.readFileSync(path.join(root, '.reqzen-ignore'), 'utf8'); } catch { /* the default applies */ }
  const rules = ignore.parse(ignoreText);
  const bundle = { workspace: { id: str(workspace.id, 200) || '', name: str(workspace.name, 120) || 'Workspace', defaults: isObject(workspace.defaults) ? workspace.defaults : {} }, environments: [], requests: [], flows: [], overrides: [], ignore: ignoreText };
  let count = 0;
  const each = (rel, handle) => {
    for (const e of readDir(root, rel)) {
      const r = `${rel}/${e.name}`;
      if (rules.test(r) || !e.name.endsWith('.json') || !(e.isFile() || e.isSymbolicLink())) continue;
      if (++count > MAX_FILES) { if (count === MAX_FILES + 1) problems.push({ file: rel, message: `Stopped reading: more than ${MAX_FILES} files.` }); continue; }
      const data = loadJson(path.join(root, r), r, problems);
      if (!isObject(data)) continue;
      handle(data, r);
    }
  };
  const expect = (data, kind, r) => { if (data.kind !== kind) { problems.push({ file: r, message: `Skipped: expected a ${kind} file.` }); return false; } if (!Number.isInteger(data.schema) || data.schema > SCHEMA) { problems.push({ file: r, message: 'Skipped: made by a newer version of the app.' }); return false; } return true; };
  each('environments', (d, r) => { if (expect(d, KINDS.environment, r)) { const v = checkEnvironment(d, r, problems); if (v) bundle.environments.push(v); } });
  for (const folder of readDir(root, 'requests').filter((e) => e.isDirectory())) {
    each(`requests/${folder.name}`, (d, r) => { if (expect(d, KINDS.request, r)) { const v = checkRequest(d, r, folder.name, problems); if (v) bundle.requests.push(v); } });
  }
  each('flows', (d, r) => { if (expect(d, KINDS.flow, r)) { const v = checkFlow(d, r, problems); if (v) bundle.flows.push(v); } });
  each('overrides', (d, r) => { if (expect(d, KINDS.override, r)) { const v = checkOverride(d, r, problems); if (v) bundle.overrides.push(v); } });
  const ids = new Set();
  bundle.environments = bundle.environments.filter((e) => (ids.has(e.id) ? (problems.push({ file: 'environments', message: `Skipped a second environment with the id ${e.id}.` }), false) : (ids.add(e.id), true)));
  return { ok: true, bundle, problems };
}

module.exports = { read };
