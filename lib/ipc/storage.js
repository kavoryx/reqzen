// Settings › Data (S17): backups, restore and reset for the app's JSON stores. See lib/storage/stores.js.
module.exports = function register(ctx) {
  const { ipcMain } = require('electron');
  const stores = require('../storage/stores');
  const fail = (error) => ({ ok: false, problems: [error instanceof Error ? error.message : 'That did not work.'] });

  ipcMain.handle('storage:list', () => {
    try { return { ok: true, stores: stores.listStores(stores.storeMap(ctx)), events: stores.recentEvents() }; } catch (error) { return fail(error); }
  });
  ipcMain.handle('storage:restore', (_event, input) => {
    try { stores.restoreStore(stores.storeMap(ctx), input.store, input.backupId); return { ok: true, stores: stores.listStores(stores.storeMap(ctx)), events: stores.recentEvents() }; } catch (error) { return fail(error); }
  });
  ipcMain.handle('storage:reset', (_event, input) => {
    try { stores.resetStore(stores.storeMap(ctx), input.store); return { ok: true, stores: stores.listStores(stores.storeMap(ctx)), events: stores.recentEvents() }; } catch (error) { return fail(error); }
  });
};
