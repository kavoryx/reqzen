// Settings in its own window on macOS (step S52), behind the `settingswindow` flag. The window loads the same page as the
// main window, so it gets the same preload, the same locked-down web preferences and the same navigation guards
// (those attach to every web contents, see lib/externalLinks.js).
const path = require('path');
const { hardenedWebPreferences } = require('./windowSecurity');
const { platformWindowOptions } = require('./windowOptions');

const SECTION = /^[a-z][a-z0-9-]{0,40}$/;

/** True when Settings should open in its own window. */
function wantsSettingsWindow({ platform, flags }) {
  return platform === 'darwin' && !!flags && flags.isEnabled('settingswindow');
}

function createSettingsWindowManager({ BrowserWindow, root, platform = process.platform, dark = () => false, onClosed } = {}) {
  let win = null;
  return {
    /** Opens the window, or brings the open one forward and moves it to `section`. Returns the window. */
    open(section) {
      const safe = typeof section === 'string' && SECTION.test(section) ? section : 'appearance';
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show();
        win.focus();
        win.webContents.send('settings:section', safe);
        return win;
      }
      win = new BrowserWindow({
        width: 980,
        height: 720,
        minWidth: 720,
        minHeight: 480,
        title: 'Reqzen Settings',
        icon: path.join(root, 'build', 'icon.png'),
        show: !(process.env.REQZEN_E2E_HIDDEN === '1'),
        ...platformWindowOptions(platform, dark()),
        webPreferences: hardenedWebPreferences(root),
      });
      win.on('closed', () => { win = null; if (onClosed) onClosed(); });
      void win.loadFile(path.join(root, 'app', 'renderer', 'index.html'), { query: { window: 'settings', section: safe } });
      return win;
    },
    get current() { return win && !win.isDestroyed() ? win : null; },
  };
}

module.exports = { wantsSettingsWindow, createSettingsWindowManager };
