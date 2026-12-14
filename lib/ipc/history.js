// Split from main.js (step S03). IPC handlers and helpers for this area. Shared state and cross-area helpers live on `ctx`.

module.exports = function register(ctx) {
  const { AppError } = require('../errors/AppError');
  const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session } = require('electron');
  const fs = require('fs');
  const crypto = require('crypto');
  const responseMappings = require('../responseMappings');


  ipcMain.handle('history:list', (_event, input) => {
    if (!ctx.historyStore) throw new AppError('E_HISTORY_UNAVAILABLE', { message: ctx.historyStoreError || 'Request history is unavailable.' });
    return ctx.historyStore.listPage(input);
  });

  ipcMain.handle('history:get', (_event, id) => ({
    entry: ctx.historyStore && typeof id === 'string' ? ctx.historyStore.get(id) : null,
  }));

  ipcMain.handle('history:recent', (_event, input) => {
    if (!ctx.historyStore) throw new AppError('E_HISTORY_UNAVAILABLE', { message: ctx.historyStoreError || 'Request history is unavailable.' });
    const limit = Number.isInteger(input && input.limit) ? input.limit : 20;
    const entries = ctx.historyStore.listRecent({ limit, hiddenKeys: new Set(ctx.readRecentHidden()) });
    const workspaces = new Map(ctx.readWorkspaceSnapshots().map((item) => [item.id, ctx.workspaceSnapshotSummary(item)]));
    return {
      entries: entries.map((entry) => ({
        ...entry,
        snapshotName: workspaces.get(entry.workspaceId)?.name || 'Unavailable snapshot',
        available: workspaces.has(entry.workspaceId),
      })),
    };
  });

  ipcMain.handle('history:hideRecent', (_event, input) => {
    if (!ctx.recentHiddenFile || !input || typeof input.key !== 'string') {
      return { ok: false, problems: ['Choose a recent API to remove.'] };
    }
    ctx.saveRecentHidden([...ctx.readRecentHidden(), input.key]);
    return { ok: true };
  });

  ipcMain.handle('history:clearRecent', () => {
    if (!ctx.historyStore) return { ok: false, problems: ['Request history is unavailable.'] };
    const all = ctx.historyStore.listRecent({ limit: 2000 });
    if (ctx.recentHiddenFile) ctx.saveRecentHidden([...ctx.readRecentHidden(), ...all.map((entry) => entry.key)]);
    return { ok: true };
  });

  ipcMain.handle('history:pin', (_event, input) => {
    if (!ctx.historyStore || !input || typeof input.id !== 'string') return { ok: false, problems: ['Choose a history entry.'] };
    const entry = ctx.historyStore.setPinned(input.id, input.pinned === true);
    return entry ? { ok: true, entry } : { ok: false, problems: ['That history entry no longer exists.'] };
  });

  ipcMain.handle('history:delete', (_event, id) => {
    if (!ctx.historyStore || typeof id !== 'string') return { ok: false, problems: ['Choose a history entry.'] };
    ctx.historyStore.remove(id);
    return { ok: true };
  });

  ipcMain.handle('history:clear', (_event, input) => {
    if (!ctx.historyStore) return { ok: false, problems: ['The app is not ready yet.'] };
    ctx.historyStore.clear(typeof input?.workspaceId === 'string' ? input.workspaceId : null,
      typeof input?.operationId === 'string' ? input.operationId : '');
    return { ok: true };
  });

  ipcMain.handle('history:export', async (_event, id) => {
    if (!ctx.historyStore || typeof id !== 'string') return { ok: false, problems: ['Choose a history entry to export.'] };
    const entry = ctx.historyStore.get(id);
    if (!entry) return { ok: false, problems: ['That history entry no longer exists.'] };
    const choice = await dialog.showSaveDialog({
      defaultPath: 'reqzen-request-history.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (choice.canceled || !choice.filePath) return { ok: false, cancelled: true };
    fs.writeFileSync(choice.filePath, JSON.stringify(entry, null, 2), { mode: 0o600 });
    return { ok: true };
  });

  ipcMain.handle('largeResponse:save', async (_event, id) => {
    const file = require('../largeResponse').fileFor(id);
    if (!file) return { ok: false, problems: ['That response is no longer available. Send the request again.'] };
    const choice = await dialog.showSaveDialog({ defaultPath: `reqzen-response${require('path').extname(file)}` });
    if (choice.canceled || !choice.filePath) return { ok: false, cancelled: true };
    fs.copyFileSync(file, choice.filePath);
    fs.chmodSync(choice.filePath, 0o600);
    return { ok: true };
  });

  ipcMain.handle('largeResponse:open', async (_event, id) => {
    const file = require('../largeResponse').fileFor(id);
    if (!file) return { ok: false, problems: ['That response is no longer available. Send the request again.'] };
    const { shell } = require('electron');
    const failure = await shell.openPath(file);
    return failure ? { ok: false, problems: [failure] } : { ok: true };
  });

  ipcMain.handle('responseMappings:list', () => {
    if (!ctx.responseMappingsFile) throw new AppError('E_MAPPINGS_UNAVAILABLE', { message: 'Response mappings are unavailable.' });
    return { mappings: responseMappings.load(ctx.responseMappingsFile).map((item) => ctx.failedResponseMappings.has(item.id)
      ? { ...item, lastError: ctx.failedResponseMappings.get(item.id) } : item) };
  });

  ipcMain.handle('responseMappings:save', (_event, input) => {
    if (!ctx.responseMappingsFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const checked = responseMappings.validate(input, ctx.savedVariables(), ctx.knownEnvironmentIds());
    if (checked.problems.length) return { ok: false, problems: checked.problems };
    const mappings = responseMappings.load(ctx.responseMappingsFile);
    const conflict = mappings.find((item) => item.variableId === checked.value.variableId
      && item.environmentId === checked.value.environmentId);
    if (conflict) return { ok: false, problems: ['This variable already has an automatic source in this environment. Remove it first.'] };
    const mapping = { ...checked.value, id: crypto.randomUUID(), lastError: '' };
    responseMappings.save(ctx.responseMappingsFile, [...mappings, mapping]);
    return { ok: true, mapping };
  });

  ipcMain.handle('responseMappings:delete', (_event, id) => {
    if (!ctx.responseMappingsFile || typeof id !== 'string') return { ok: false, problems: ['Choose a response mapping.'] };
    responseMappings.save(ctx.responseMappingsFile, responseMappings.load(ctx.responseMappingsFile).filter((item) => item.id !== id));
    ctx.failedResponseMappings.delete(id);
    return { ok: true };
  });};
