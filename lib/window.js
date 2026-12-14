// Split from main.js (step S03). Window creation and menu. Shared state and cross-area helpers live on `ctx`.

module.exports = function register(ctx) {
  const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, screen, session } = require('electron');
  const path = require('path');
  const { platformWindowOptions } = require('./windowOptions');
  const { nextZoomFactor, zoomAction } = require('./zoomShortcuts');
  const windowState = require('./windowState');
  const { hardenedWebPreferences } = require('./windowSecurity');
  const os = require('os');
  const materials = require('./materials');
  const systemIntegration = require('./systemIntegration');
  const { createSettingsWindowManager, wantsSettingsWindow } = require('./settingsWindow');
  const commands = require('./commands/registry');
  const preferences = require('./preferences');
  const ROOT = path.join(__dirname, '..');


  const MAX_SNAPSHOT_BYTES = 50 * 1024 * 1024;ctx.windowAppearanceMode = 'system';
  const CONTENT_POLICY = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join('; ');

  function createWindow({ secondary = false } = {}) {
    const darkChrome = ctx.windowAppearanceMode === 'dark'
      || (ctx.windowAppearanceMode === 'system' && nativeTheme.shouldUseDarkColors);
    // Size, position and maximised state come back from last time, kept on a display that still exists (step S52).
    // If the saved state cannot be read for any reason the window simply opens at the default size.
    let stateStore = { read: () => windowState.sanitizeState(null), save() {}, flush() {} };
    let remembered = windowState.sanitizeState(null);
    try {
      stateStore = windowState.createWindowStateStore({ file: path.join(app.getPath('userData'), 'window-state.json') });
      const primary = screen.getPrimaryDisplay();
      const areas = [primary.workArea, ...screen.getAllDisplays().filter((d) => d.id !== primary.id).map((d) => d.workArea)];
      const saved = stateStore.read();
      if (secondary && saved.x !== undefined) { saved.x += 32; saved.y += 32; }
      remembered = windowState.fitToDisplays(saved, areas);
    } catch { /* default size */ }
    // Window material (vibrancy / Mica) or the solid look, from what this system supports and the accessibility switches.
    const solidColor = darkChrome ? '#171B22' : '#F6F7F9';
    ctx.material = materials.currentMaterial({ nativeTheme, packaged: app.isPackaged, osRelease: os.release() });
    const win = new BrowserWindow({
      width: remembered.width,
      height: remembered.height,
      ...(remembered.x !== undefined ? { x: remembered.x, y: remembered.y } : {}),
      minWidth: Math.min(windowState.MIN.width, remembered.width),
      minHeight: Math.min(windowState.MIN.height, remembered.height),
      icon: path.join(ROOT, 'build', 'icon.png'),
      title: 'Reqzen',
      // Test runs can keep the window hidden so they do not steal focus (REQZEN_E2E_HIDDEN=1, development builds only).
      show: !(process.env.REQZEN_E2E_HIDDEN === '1' && !app.isPackaged),
      backgroundColor: darkChrome ? '#171B22' : '#F6F7F9',
      ...platformWindowOptions(process.platform, darkChrome),
      ...materials.materialWindowOptions(ctx.material.kind, process.platform, solidColor),
      webPreferences: hardenedWebPreferences(ROOT),
    });
    const loadUi = async () => {
      const file = path.join(ROOT, 'app', 'renderer', 'index.html');
      try {
        await win.loadFile(file, secondary ? { query: { window: 'secondary' } } : undefined);
      } catch (error) {
        dialog.showErrorBox('Reqzen could not open this workspace', error instanceof Error ? error.message : 'The UI file could not be loaded.');
      }
    };
    void loadUi();
    if (remembered.maximized && typeof win.maximize === 'function') win.maximize();
    let lastState = remembered;
    const rememberWindow = () => {
      if (win.isDestroyed() || win.isMinimized()) return;
      lastState = windowState.captureState(lastState, { bounds: win.getNormalBounds(), maximized: win.isMaximized(), fullScreen: win.isFullScreen() });
      stateStore.save(lastState);
    };
    // Another window may have changed settings, environments or variables: tell this page to re-read them when it comes forward.
    if (typeof win.on === 'function') {
      win.on('focus', () => sendToPage('workspace:changed'));
      if (!secondary) for (const event of ['resize', 'move', 'maximize', 'unmaximize']) win.on(event, rememberWindow);
      // A second window never overwrites where the first one lives.
      if (!secondary) win.on('close', () => { rememberWindow(); stateStore.flush(); });
    }

    // Find in page: Cmd+F (Ctrl+F elsewhere) opens the find bar in the page. Edit roles keep copy and paste working.
    const sendToPage = (channel, ...args) => { if (!win.isDestroyed()) win.webContents.send(channel, ...args); };
    win.webContents.on('found-in-page', (_event, result) => sendToPage('find:result', { active: result.activeMatchOrdinal, total: result.matches }));
    win.webContents.on('before-input-event', (event, input) => {
      const action = zoomAction(input, process.platform);
      if (!action) return;
      event.preventDefault();
      win.webContents.setZoomFactor(nextZoomFactor(win.webContents.getZoomFactor(), action));
    });
    // The menu is built from the command registry (step S50): labels, shortcuts and enabled states come from
    // lib/commands/registry.js. Page commands are sent to the page as `command:run`; main commands run here.
    const handlers = {
      'window.close': () => sendToPage('window:close-request'),
      'window.new': () => { createWindow({ secondary: true }); },
    };
    const platform = process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux';
    const run = (id) => {
      if (handlers[id]) { void handlers[id](); return; }
      sendToPage('command:run', id);
    };
    ctx.rebuildMenu = () => {
      let shortcuts = null;
      try { shortcuts = ctx.preferencesFile ? preferences.load(ctx.preferencesFile).shortcuts : null; } catch { shortcuts = null; }
      Menu.setApplicationMenu(Menu.buildFromTemplate(commands.buildMenuTemplate({ platform, shortcuts, state: ctx.commandState || {}, run })));
    };
    ctx.rebuildMenu();
  }
  const settingsWindows = createSettingsWindowManager({
    BrowserWindow, root: ROOT, dark: () => ctx.windowAppearanceMode === 'dark' || (ctx.windowAppearanceMode === 'system' && nativeTheme.shouldUseDarkColors),
  });
  // Notifications, taskbar progress and recent folders (step S54). Handlers use ctx.integration and fall back to nothing if it is absent.
  const focusMainWindow = () => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  };
  const windowsNow = () => { try { return BrowserWindow.getAllWindows(); } catch { return []; } };
  ctx.integration = {
    notifier: systemIntegration.createNotifier({
      Notification: (() => { try { return require('electron').Notification; } catch { return null; } })(),
      getWindows: windowsNow,
      isEnabled: () => { try { return ctx.savedPreferences().notifyWhenDone !== false; } catch { return false; } },
      onClick: focusMainWindow,
    }),
    progress: systemIntegration.createProgress({ getWindows: windowsNow }),
    recents: systemIntegration.createRecents({ app, fs: require('fs') }),
  };
  ctx.integration.track = (kind, id, task, okOf) => systemIntegration.track(ctx.integration, kind, id, task, okOf);
  ctx.openSettingsWindow = (section) => {
    if (!wantsSettingsWindow({ platform: process.platform, flags: ctx.flags })) return false;
    settingsWindows.open(section);
    return true;
  };
  Object.assign(ctx, { MAX_SNAPSHOT_BYTES, CONTENT_POLICY, createWindow });
};
