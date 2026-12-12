// Split from main.js (step S03). IPC handlers and helpers for this area. Shared state and cross-area helpers live on `ctx`.

module.exports = function register(ctx) {
  const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session } = require('electron');
  const customRequests = require('../customRequests');
  const preferences = require('../preferences');


  // Appearance: light, dark or system, and the colour palette.
  ipcMain.handle('preferences:get', () => ({ preferences: ctx.preferencesFile ? preferences.load(ctx.preferencesFile) : { ...preferences.DEFAULTS } }));

  ipcMain.handle('preferences:save', (_event, input) => {
    if (!ctx.preferencesFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const previous = ctx.savedPreferences();
    const saved = preferences.save(ctx.preferencesFile, input && input.preferences);
    try {
      ctx.historyStore?.setOptions(saved.requestHistory);
    } catch (error) {
      try { preferences.save(ctx.preferencesFile, previous); } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], 'Could not change history settings or restore previous preferences.');
      }
      throw error;
    }
    if (typeof ctx.rebuildMenu === 'function') ctx.rebuildMenu();
    return { ok: true, preferences: saved };
  });

  // Requests built by hand (or from curl) for APIs outside the imported contract.
  ipcMain.handle('customRequests:list', () => ({ requests: ctx.savedCustomRequests() }));

  ipcMain.handle('customRequests:save', (_event, input) => {
    if (!ctx.customFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const { problems, value } = customRequests.validate(input && input.request);
    if (problems.length > 0) return { ok: false, problems };
    const list = ctx.savedCustomRequests();
    const id = input && typeof input.id === 'string' ? input.id : '';
    if (id && !list.some((r) => r.id === id)) return { ok: false, problems: ['That request no longer exists.'] };
    if (!id && list.length >= customRequests.MAX_REQUESTS) return { ok: false, problems: [`You can keep up to ${customRequests.MAX_REQUESTS} requests.`] };
    const next = id ? list.map((r) => (r.id === id ? { ...value, id } : r)) : [...list, { ...value, id: customRequests.newId() }];
    customRequests.save(ctx.customFile, next);
    return { ok: true, requests: next };
  });

  ipcMain.handle('customRequests:delete', (_event, id) => {
    if (!ctx.customFile || typeof id !== 'string') return { ok: false, problems: ['Choose a request to delete.'] };
    const next = ctx.savedCustomRequests().filter((r) => r.id !== id);
    customRequests.save(ctx.customFile, next);
    return { ok: true, requests: next };
  });};
