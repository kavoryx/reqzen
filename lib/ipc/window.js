// Split from main.js (step S03). IPC handlers and helpers for this area. Shared state and cross-area helpers live on `ctx`.

module.exports = function register(ctx) {
  const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session } = require('electron');


  ipcMain.handle('find:run', (event, input) => {
    const text = input && typeof input.text === 'string' ? input.text.slice(0, 200) : '';
    if (text !== '') event.sender.findInPage(text, { findNext: input.findNext === true, forward: input.forward !== false });
    else event.sender.stopFindInPage('clearSelection');
  });

  // Commands (step S50): the renderer reads labels and shortcuts from the registry, and reports the few facts
  // that enable or disable menu items. The menu is rebuilt only when those facts change.
  const commands = require('../commands/registry');
  const preferencesStore = require('../preferences');
  const currentShortcuts = () => {
    try { return ctx.preferencesFile ? preferencesStore.load(ctx.preferencesFile).shortcuts : null; } catch { return null; }
  };
  ipcMain.handle('commands:list', () => {
    const platform = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux';
    return { commands: commands.listForRenderer(platform, currentShortcuts(), ctx.commandState || {}) };
  });
  ipcMain.handle('commands:state', (_event, state) => {
    const next = { requestOpen: state.requestOpen === true, snapshotLoaded: state.snapshotLoaded === true, chatEnabled: state.chatEnabled === true };
    const changed = JSON.stringify(next) !== JSON.stringify(ctx.commandState || {});
    ctx.commandState = next;
    if (changed && typeof ctx.rebuildMenu === 'function') ctx.rebuildMenu();
    return { ok: true };
  });

  // Settings in its own window (macOS, flag `settingswindow`). `opened:false` tells the page to show Settings in place.
  ipcMain.handle('window:open-settings', (_event, input) => ({ opened: typeof ctx.openSettingsWindow === 'function' && ctx.openSettingsWindow(input && input.section) === true }));

  ipcMain.handle('window:close', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.close();
  });

  ipcMain.handle('window:text-scale', (event, scale) => {
    if (!Number.isInteger(scale) || scale < 80 || scale > 150 || scale % 10 !== 0) {
      return { ok: false, problem: 'Choose a text size between 80% and 150%.' };
    }
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return { ok: false, problem: 'The window is unavailable.' };
    win.webContents.setZoomFactor(scale / 100);
    return { ok: true };
  });

  ipcMain.handle('window:appearance', (event, mode) => {
    if (!['system', 'light', 'dark'].includes(mode)) return { ok: false, problem: 'Choose system, light, or dark appearance.' };
    ctx.windowAppearanceMode = mode;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) {
      const dark = mode === 'dark' || (mode === 'system' && nativeTheme.shouldUseDarkColors);
      win.setBackgroundColor(dark ? '#171B22' : '#F6F7F9');
      if (process.platform === 'win32') {
        win.setTitleBarOverlay({
          color: dark ? '#171B22' : '#F6F7F9',
          symbolColor: dark ? '#A3ADBD' : '#526071',
          height: 48,
        });
      }
    }
    return { ok: true };
  });

  // The material can change while the app runs (Reduce transparency or a high-contrast theme switched on or off).
  const materials = require('./../materials');
  const refreshMaterial = () => {
    const next = materials.currentMaterial({ nativeTheme, packaged: require('electron').app.isPackaged, osRelease: require('os').release() });
    if (ctx.material && ctx.material.kind === next.kind) return;
    ctx.material = next;
    const dark = ctx.windowAppearanceMode === 'dark' || (ctx.windowAppearanceMode === 'system' && nativeTheme.shouldUseDarkColors);
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed()) continue;
      materials.applyMaterial(win, next.kind, process.platform, dark ? '#171B22' : '#F6F7F9');
      win.webContents.send('material:changed', next);
    }
  };
  // The operating system's accent colour, for the "Follow system" palette. Null where the system has none to give.
  const readAccent = () => {
    try {
      const { systemPreferences } = require('electron');
      const value = typeof systemPreferences.getAccentColor === 'function' ? systemPreferences.getAccentColor() : '';
      return /^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(String(value)) ? String(value) : null;
    } catch { return null; }
  };
  ipcMain.handle('window:accent', () => ({ color: readAccent() }));
  let lastAccent = readAccent();
  const announceAccent = () => {
    const next = readAccent();
    if (next === lastAccent) return;
    lastAccent = next;
    for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send('accent:changed', { color: next });
  };
  try { require('electron').systemPreferences.on('accent-color-changed', announceAccent); } catch { /* not on this platform */ }
  // A folder the operating system asked Reqzen to open. Read once: asking again returns nothing.
  ipcMain.handle('window:pending-folder', () => {
    const pending = ctx.pendingFolder || null;
    ctx.pendingFolder = null;
    return { folder: pending ? pending.folder : null, name: pending ? pending.name : null };
  });
  ipcMain.handle('window:material', () => ctx.material || { kind: 'none', reason: 'Not decided yet.' });

  nativeTheme.on('updated', () => {
    refreshMaterial();
    announceAccent();
    if (ctx.windowAppearanceMode !== 'system' || process.platform !== 'win32') return;
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed()) continue;
      const dark = nativeTheme.shouldUseDarkColors;
      win.setBackgroundColor(dark ? '#171B22' : '#F6F7F9');
      win.setTitleBarOverlay({
        color: dark ? '#171B22' : '#F6F7F9',
        symbolColor: dark ? '#A3ADBD' : '#526071',
        height: 48,
      });
    }
  });

  ipcMain.handle('find:stop', (event) => {
    event.sender.stopFindInPage('clearSelection');
  });};
