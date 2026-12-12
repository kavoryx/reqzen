// Workspace folders (step S67): export the app's saved data to a folder of plain files, look at a folder before importing it, import it
// without deleting anything, and read the report of the last rescan. Secrets are never written (see lib/workspace/secrets.js).
const fs = require('fs');
const crypto = require('crypto');

module.exports = function register(ctx) {
  const { dialog, ipcMain } = require('electron');
  const storage = require('../storage');
  const environments = require('../environments');
  const variables = require('../variables');
  const customRequests = require('../customRequests');
  const library = require('../library');
  const convert = require('../workspace/convert');
  const writer = require('../workspace/writer');
  const reader = require('../workspace/reader');

  let pending = null; // the folder looked at last: { id, bundle }

  const readFlows = () => { try { const d = storage.readJson(ctx.chatFlowsFile); return d && Array.isArray(d.flows) ? d.flows : []; } catch { return []; } };
  const countOf = (bundle) => ({
    environments: bundle.environments.length, variables: (bundle.workspace.defaults.variables || []).length,
    requests: bundle.requests.length, flows: bundle.flows.length, overrides: bundle.overrides.length,
  });
  const names = (list) => list.map((x) => x.id);

  function currentBundle() {
    const snapshot = ctx.openSnapshot || {};
    return convert.fromApp({
      id: (pending && pending.workspaceId) || `ws-${crypto.randomUUID()}`, name: ctx.workspaceName || 'My workspace',
      environments: environments.load(ctx.envFile), variables: variables.load(ctx.variablesFile), customRequests: customRequests.load(ctx.customFile),
      library: library.load(ctx.libraryFile), flows: readFlows(), operations: snapshot.operations || [],
      customFieldDefinitions: snapshot.customFieldDefinitions || [], apiFieldDefinitions: snapshot.apiFieldDefinitions || [],
    });
  }

  async function chooseFolder(title) {
    const choice = await dialog.showOpenDialog({ title, properties: ['openDirectory', 'createDirectory'] });
    return choice.canceled || !choice.filePaths || !choice.filePaths[0] ? null : choice.filePaths[0];
  }

  ipcMain.handle('workspaceFolder:export', async (_event, input) => {
    if (!ctx.envFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const folder = await chooseFolder('Choose the folder for the workspace files');
    if (!folder) return { ok: false, cancelled: true };
    // Keep the workspace id of a folder that already holds one, so saving again is the same workspace.
    let existing = null;
    try { const found = reader.read(folder); if (found.ok) existing = found.bundle.workspace; } catch { /* a new folder */ }
    const bundle = currentBundle();
    if (existing && existing.id) { bundle.workspace.id = existing.id; bundle.workspace.name = existing.name || bundle.workspace.name; }
    const result = writer.write(folder, bundle, { onFinding: input && input.onFinding === 'block' ? 'block' : 'omit' });
    if (!result.ok) return { ok: false, problems: result.problems, blocked: (result.blocked || []).map((b) => b.label) };
    return {
      ok: true, folder: require('path').basename(folder), written: result.written.length, unchanged: result.unchanged.length, removed: result.removed.length,
      omitted: result.omitted.map((o) => o.label), ignored: result.ignored.length, problems: result.problems,
    };
  });

  ipcMain.handle('workspaceFolder:preview', async () => {
    if (!ctx.envFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const folder = await chooseFolder('Choose a workspace folder to look at');
    if (!folder) return { ok: false, cancelled: true };
    const found = reader.read(folder);
    if (!found.ok) return { ok: false, problems: found.problems.map((p) => p.message) };
    const have = {
      environments: new Set(names(environments.load(ctx.envFile))), requests: new Set(customRequests.load(ctx.customFile).map((r) => r.id)), flows: new Set(names(readFlows())),
    };
    const bundle = found.bundle;
    pending = { id: `workspace-${crypto.randomUUID()}`, bundle, workspaceId: bundle.workspace.id };
    const isNew = (set, list) => list.filter((x) => !set.has(x.id)).length;
    return {
      ok: true, id: pending.id, name: bundle.workspace.name, counts: countOf(bundle),
      newItems: { environments: isNew(have.environments, bundle.environments), requests: isNew(have.requests, bundle.requests.filter((r) => r.kind === 'custom')), flows: isNew(have.flows, bundle.flows) },
      problems: found.problems.map((p) => `${p.file}: ${p.message}`),
    };
  });

  ipcMain.handle('workspaceFolder:import', (_event, input) => {
    if (!pending || !input || input.id !== pending.id) return { ok: false, problems: ['Look at the folder again first.'] };
    const update = input.mode === 'update';
    const app = convert.toApp(pending.bundle);
    const done = { added: 0, updated: 0, skipped: 0, overrides: { applied: 0, notInCatalog: 0 } };
    const merge = (current, incoming, idOf, accept) => {
      const out = [...current];
      for (const item of incoming) {
        const at = out.findIndex((c) => idOf(c) === idOf(item));
        if (at < 0) { if (accept(item, out)) { out.push(item); done.added += 1; } else done.skipped += 1; } else if (update) { out[at] = item; done.updated += 1; } else done.skipped += 1;
      }
      return out;
    };
    const envs = merge(environments.load(ctx.envFile), app.environments, (e) => e.id, (e, all) => all.length < environments.MAX_USER_ENVIRONMENTS && !all.some((c) => c.name.toLowerCase() === e.name.toLowerCase()));
    environments.save(ctx.envFile, envs);
    const vars = merge(variables.load(ctx.variablesFile), app.variables, (v) => v.id, (v, all) => !all.some((c) => c.name.toLowerCase() === v.name.toLowerCase()));
    variables.save(ctx.variablesFile, vars);
    customRequests.save(ctx.customFile, merge(customRequests.load(ctx.customFile), app.customRequests, (r) => r.id, (r, all) => all.length < customRequests.MAX_REQUESTS));
    const flows = merge(readFlows(), app.flows, (f) => f.id, (f, all) => !all.some((c) => c.name.toLowerCase() === f.name.toLowerCase()));
    storage.writeJson(ctx.chatFlowsFile, { version: 1, flows });
    const current = library.load(ctx.libraryFile);
    const key = library.itemKey;
    const addItems = (have, incoming) => [...have, ...incoming.filter((i) => !have.some((h) => key(h) === key(i)))];
    library.save(ctx.libraryFile, {
      favourites: addItems(current.favourites, app.library.favourites),
      hiddenApis: addItems(current.hiddenApis, app.library.hiddenApis),
      collections: [...current.collections.map((c) => { const inc = app.library.collections.find((x) => x.id === c.id); return inc ? { ...c, items: addItems(c.items, inc.items) } : c; }),
        ...app.library.collections.filter((c) => !current.collections.some((x) => x.id === c.id))],
    });
    // Edits to scanned operations go onto the open catalog's custom fields, for the operations that are in it.
    if (ctx.openSnapshot && app.overrides.length && ctx.activeSnapshotId) {
      const ids = new Set(ctx.openSnapshot.operations.map((o) => o.operationId));
      const values = Object.fromEntries(ctx.openSnapshot.operations.map((o) => [o.operationId, { ...(o.customFields || {}) }]));
      const definitions = [...(ctx.openSnapshot.customFieldDefinitions || [])];
      for (const o of app.overrides) {
        if (!ids.has(o.operationId)) { done.overrides.notInCatalog += 1; continue; }
        for (const [field, edit] of Object.entries(o.edits)) {
          if (!field.startsWith('customFields.') || typeof edit.value !== 'string') continue;
          const k = field.slice('customFields.'.length);
          if (!definitions.some((d) => d.key === k)) definitions.push({ key: k, label: k, visible: true });
          values[o.operationId][k] = edit.value; done.overrides.applied += 1;
        }
      }
      if (done.overrides.applied) {
        const saved = ctx.saveCustomMetadata({ definitions, values, apiFieldDefinitions: ctx.openSnapshot.apiFieldDefinitions });
        if (!saved.ok) { done.overrides.applied = 0; done.overrides.problem = saved.problem; }
      }
    } else done.overrides.notInCatalog = app.overrides.length;
    pending = null;
    return { ok: true, ...done };
  });

  ipcMain.handle('workspaceFolder:rescanReport', () => ({ ok: true, report: ctx.lastRescanReport || null }));
};
