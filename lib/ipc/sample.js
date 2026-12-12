// Sample workspace IPC (step S41). Thin: the rules are in lib/sample/manager.js. The server stops when the app quits.
const { createSampleManager } = require('../sample/manager');

module.exports = function register(ctx) {
  const { app, ipcMain } = require('electron');
  let manager = null;
  const get = () => {
    if (!manager) {
      manager = createSampleManager({
        readSnapshots: () => (ctx.readWorkspaceSnapshots ? ctx.readWorkspaceSnapshots() : []),
        saveSnapshots: (items) => ctx.saveWorkspaceSnapshots(items),
        openText: (name, text) => ctx.openSnapshotText(name, text),
        activate: (id) => ctx.activateWorkspaceSnapshot(id),
        activeId: () => ctx.activeSnapshotId,
        removeSnapshot: (id) => ctx.removeWorkspaceSnapshot(id),
      });
      ctx.sampleManager = manager;
    }
    return manager;
  };
  const wrap = (fn) => async () => {
    try { return await fn(get()); } catch (error) { return { ok: false, problems: [error instanceof Error ? error.message : 'The sample workspace could not be started.'] }; }
  };

  // Status also brings a sample that was left from the last run back to life, so its calls work again after a restart.
  ipcMain.handle('sample:status', wrap(async (m) => ({ ok: true, ...(await m.restore()) })));
  ipcMain.handle('sample:start', wrap((m) => m.start()));
  ipcMain.handle('sample:remove', wrap(async (m) => ({ ...(await m.remove()), activeId: ctx.activeSnapshotId || '' })));
  app.on('will-quit', () => { if (manager) void manager.stop(); });
};
