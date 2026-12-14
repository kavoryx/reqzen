// Home screen IPC (step S42): discovered projects (folder names only) and the opt-in activation counters. Thin; rules are in lib/discovery and lib/activation.
const { discoverCandidates } = require('../discovery/projects');
const { createCounters } = require('../activation/counters');

module.exports = function register(ctx) {
  const { app, ipcMain } = require('electron');
  const counters = createCounters({ file: () => ctx.activationFile });
  ctx.activationCounters = counters;

  // Folders that are already open as sources are left out; the page can add more to leave out (for example ones it has just scanned).
  ipcMain.handle('home:discover', (_event, input) => {
    const exclude = input && Array.isArray(input.exclude) ? input.exclude.filter((p) => typeof p === 'string').slice(0, 100) : [];
    // Tests point discovery at a temporary folder; a packaged app always uses the real home folder.
    const home = !app.isPackaged && process.env.REQZEN_DISCOVERY_HOME ? process.env.REQZEN_DISCOVERY_HOME : undefined;
    try { return { ok: true, projects: discoverCandidates({ exclude, ...(home ? { home } : {}) }) }; } catch { return { ok: true, projects: [] }; }
  });
  ipcMain.handle('activation:get', () => ({ ok: true, ...counters.get() }));
  ipcMain.handle('activation:setEnabled', (_event, input) => ({ ok: true, ...counters.setEnabled(!!(input && input.enabled === true)) }));
  ipcMain.handle('activation:record', (_event, input) => ({ ok: true, ...counters.record(input && input.event, input && input.path) }));
  ipcMain.handle('activation:clear', () => ({ ok: true, ...counters.clear() }));
};
