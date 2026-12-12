// Request scripts (step S59). Off unless the `scripting` flag is on. Everything here runs in the main process.
module.exports = function register(ctx) {
  const { ipcMain } = require('electron');
  const storage = require('../storage');
  const path = require('path');
  const { app } = require('electron');
  const { createScriptStore } = require('../script/store');
  const { createScriptHooks } = require('../script/hooks');

  let store = null;
  Object.defineProperty(ctx, 'scriptStore', {
    configurable: true,
    get() { if (!store) store = createScriptStore({ file: path.join(app.getPath('userData'), 'scripts.json'), storage }); return store; },
  });
  ctx.scriptHooks = createScriptHooks(ctx);
  const off = () => ({ ok: false, problems: ['Scripting is turned off.'] });
  const on = () => Boolean(ctx.scriptHooks.enabled());

  ipcMain.handle('scripts:get', (_event, operationId) => {
    if (!on()) return { available: false, script: null, acknowledged: false };
    return { available: true, script: ctx.scriptStore.get(operationId), acknowledged: ctx.scriptStore.isAcknowledged(ctx.activeSnapshotId) };
  });
  ipcMain.handle('scripts:save', (_event, input) => on() ? ctx.scriptStore.save(input?.operationId, { pre: input?.pre, post: input?.post }) : off());
  ipcMain.handle('scripts:setEnabled', (_event, input) => on() ? ctx.scriptStore.setEnabled(input?.operationId, input?.enabled === true, ctx.activeSnapshotId) : off());
  ipcMain.handle('scripts:acknowledge', () => on() ? ctx.scriptStore.acknowledge(ctx.activeSnapshotId) : off());
  ipcMain.handle('scripts:delete', (_event, operationId) => on() ? ctx.scriptStore.delete(operationId) : off());
  ipcMain.handle('scripts:import', (_event, input) => on() ? ctx.scriptStore.importScripts(input?.scripts) : off());
};
