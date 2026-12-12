// Agent-readiness IPC (step S46, doc 09). Thin: the rules are in lib/readiness/*. Behind the `readiness` feature flag. Scoring and the
// factual suggestions need no network. A model is used for suggestions only when the user asks for it and one is reachable; its answer is
// checked and its text is never saved until the user accepts it (accepting is a separate call). Accepted text is kept in a small overlay
// file, not in the scan, so undo is exact and the scan stays as scanned.
const storage = require('../storage');
const aiRedaction = require('../aiRedaction');
const { scoreCatalog } = require('../readiness/score');
const { suggestFor } = require('../readiness/suggest');
const { cleanEdit } = require('../readiness/edits');
const exporter = require('../readiness/export');

const OFF = { ok: false, problems: ['Agent readiness is turned off.'] };
const MAX_EDITS = 5000;
const MAX_SUGGEST = 20;

module.exports = function register(ctx) {
  const { ipcMain } = require('electron');
  const enabled = () => !ctx.flags || ctx.flags.isEnabled('readiness');
  const operations = () => {
    const view = ctx.currentView ? ctx.currentView() : null;
    return (view && Array.isArray(view.operations) ? view.operations : ctx.workspaceOperations ? ctx.workspaceOperations() : []) || [];
  };
  const idOf = (op) => op.revisionId || op.operationId;
  const readEdits = () => {
    if (!ctx.readinessEditsFile) return {};
    let data = null;
    try { data = storage.readJson(ctx.readinessEditsFile); } catch { return {}; } // no file yet, or one the storage layer could not read
    return data && data.edits && typeof data.edits === 'object' && !Array.isArray(data.edits) ? data.edits : {};
  };
  const writeEdits = (edits) => { if (ctx.readinessEditsFile) storage.writeJson(ctx.readinessEditsFile, { v: 1, edits }, { pretty: true }); };
  const report = () => {
    const ops = operations();
    const known = new Set(ops.map(idOf));
    const edits = Object.fromEntries(Object.entries(readEdits()).filter(([id]) => known.has(id)));
    return { report: scoreCatalog(ops, { edits }), edits: Object.fromEntries(Object.entries(edits).map(([id, e]) => [id, { origin: e.origin, acceptedAt: e.acceptedAt }])) };
  };

  ipcMain.handle('readiness:status', () => ({ enabled: enabled() }));
  ipcMain.handle('readiness:score', () => (enabled() ? { ok: true, ...report() } : OFF));

  ipcMain.handle('readiness:suggest', async (_event, input) => {
    if (!enabled()) return OFF;
    const wanted = new Set(Array.isArray(input && input.revisionIds) ? input.revisionIds.filter((x) => typeof x === 'string').slice(0, MAX_SUGGEST) : []);
    const edits = readEdits();
    const ops = operations().filter((o) => wanted.has(idOf(o)));
    if (ops.length === 0) return { ok: false, problems: ['Choose at least one operation.'] };
    let chat = null;
    let note = '';
    if (input && input.useAi === true) {
      const ready = ctx.modelReady ? await ctx.modelReady() : { ok: false, reason: 'No model is set up.' };
      if (ready.ok && ctx.docChat) { aiRedaction.registerSensitiveValues(ops); chat = (s, u) => ctx.docChat().chat(s, u); } else note = `AI is unavailable, so factual suggestions were made instead. ${ready.reason || ''}`.trim();
    }
    const suggestions = [];
    for (const op of ops) { const s = await suggestFor(op, { chat }); if (s) suggestions.push({ ...s, accepted: Boolean(edits[idOf(op)]) }); }
    return { ok: true, suggestions, aiUsed: chat !== null, note };
  });

  ipcMain.handle('readiness:accept', (_event, input) => {
    if (!enabled()) return OFF;
    const id = input && input.revisionId;
    if (!operations().some((o) => idOf(o) === id)) return { ok: false, problems: ['That operation is not in the catalog.'] };
    const edit = cleanEdit(input.edit);
    if (!edit) return { ok: false, problems: ['There is nothing to accept.'] };
    const edits = readEdits();
    if (Object.keys(edits).length >= MAX_EDITS && !edits[id]) return { ok: false, problems: 'Too many accepted suggestions; undo some first.'.split('|') };
    writeEdits({ ...edits, [id]: edit });
    return { ok: true, ...report() };
  });

  ipcMain.handle('readiness:undo', (_event, input) => {
    if (!enabled()) return OFF;
    const edits = readEdits();
    if (!input || !edits[input.revisionId]) return { ok: false, problems: ['Nothing to undo for that operation.'] };
    const { [input.revisionId]: _removed, ...rest } = edits;
    writeEdits(rest);
    return { ok: true, ...report() };
  });

  ipcMain.handle('readiness:export', (_event, input) => {
    if (!enabled()) return OFF;
    const kind = input && input.kind;
    const service = input && typeof input.serviceName === 'string' ? input.serviceName : '';
    const ops = operations().filter((o) => !service || o.serviceName === service);
    const edits = readEdits();
    const title = service || 'API catalog';
    let result;
    if (kind === 'llms') { const content = exporter.toLlmsTxt(ops, { title, edits }); result = { name: 'llms.txt', mime: 'text/plain', content, problems: exporter.validateLlmsTxt(content) }; }
    else if (kind === 'tools') { const tools = exporter.toToolDefinitions(ops, { edits }); result = { name: 'tool-definitions.json', mime: 'application/json', content: `${JSON.stringify(tools, null, 2)}\n`, problems: exporter.validateToolDefinitions(tools) }; }
    else if (kind === 'openapi') { const doc = exporter.toOpenApi(ops, { title, edits }); result = { name: 'openapi.enriched.json', mime: 'application/json', content: `${JSON.stringify(doc, null, 2)}\n`, problems: exporter.validateOpenApi(doc) }; }
    else return { ok: false, problems: ['Choose llms, tools or openapi.'] };
    if (result.problems.length) return { ok: false, problems: result.problems.slice(0, 10) };
    return { ok: true, ...result };
  });
};
