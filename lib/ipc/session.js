// Open tabs and unsaved edits (step S70): load on launch, save every few seconds, clear when the user chooses not to restore.
const store = require('../session/store');

module.exports = function register(ctx) {
  const { ipcMain } = require('electron');
  ipcMain.handle('session:load', () => (ctx.sessionFile ? { ok: true, session: store.load(ctx.sessionFile) } : { ok: false, problems: ['The app is not ready yet.'] }));
  ipcMain.handle('session:save', (_event, input) => {
    if (!ctx.sessionFile) return { ok: false, problems: ['The app is not ready yet.'] };
    try { const saved = store.save(ctx.sessionFile, input && input.session); return { ok: true, tabs: saved.tabs.length, savedAt: saved.savedAt }; } catch (error) { return { ok: false, problems: [error && error.message ? error.message : 'The session could not be saved.'] }; }
  });
  ipcMain.handle('session:clear', () => {
    if (!ctx.sessionFile) return { ok: false, problems: ['The app is not ready yet.'] };
    try { store.clear(ctx.sessionFile); return { ok: true }; } catch (error) { return { ok: false, problems: [error && error.message ? error.message : 'The session could not be cleared.'] }; }
  });
};
