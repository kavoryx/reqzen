// Loads the Electron main process (main.js) under test with a stub of the `electron` module, so every IPC handler can be
// called directly without opening a window. Used by the characterisation tests.
const Module = require('module');
const path = require('path');

/** A value that accepts any call or property access, so unknown Electron APIs never crash the loader. */
function anything() {
  const fn = function stub() { return anything(); };
  return new Proxy(fn, {
    get(_target, prop) {
      if (prop === 'then' || typeof prop === 'symbol') return undefined;
      if (prop === 'length') return 0;
      return anything();
    },
    set() { return true; },
    apply() { return anything(); },
    construct() { return anything(); },
  });
}

function makeElectron(userData, followSetPath = false) {
  const dialogState = { openFolder: null };
  const handlers = new Map();
  const ready = [];
  const sent = [];
  const ipcMain = {
    handle(channel, fn) {
      if (handlers.has(channel)) throw new Error(`channel registered twice: ${channel}`);
      handlers.set(channel, fn);
    },
    on() {}, once() {}, removeHandler() {},
  };
  const app = {
    // With `followSetPath` the data folder really moves when main.js sets it (profiles do this at start-up).
    setPath(name, value) { if (followSetPath && name === 'userData') userData = value; },
    getPath: (name) => (name === 'appData' ? path.dirname(userData) : userData),
    whenReady: () => ({ then(cb) { ready.push(cb); return this; }, catch() { return this; } }),
    on() {}, once() {}, quit() {}, dock: null, getVersion: () => '0.0.0-test', isPackaged: false, getName: () => 'Reqzen', name: 'Reqzen',
  };
  class BrowserWindow {
    constructor() {
      this.webContents = new Proxy({ send: (...args) => sent.push(args) }, {
        get: (target, prop) => (prop in target ? target[prop] : (prop === 'then' || typeof prop === 'symbol' ? undefined : anything())),
      });
      return new Proxy(this, { get: (target, prop) => (prop in target ? target[prop] : (prop === 'then' || typeof prop === 'symbol' ? undefined : anything())) });
    }
    static getAllWindows() { return []; }
    static getFocusedWindow() { return null; }
    static fromWebContents() { return null; }
  }
  const electron = {
    app, ipcMain, BrowserWindow,
    Menu: { setApplicationMenu() {}, buildFromTemplate: (template) => template },
    nativeTheme: { shouldUseDarkColors: false, themeSource: 'system', on() {} },
    session: { defaultSession: { webRequest: { onHeadersReceived() {} }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
    dialog: { showErrorBox() {}, showMessageBox: async () => ({ response: 0 }), showOpenDialog: async () => (dialogState.openFolder ? { canceled: false, filePaths: [dialogState.openFolder] } : { canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) },
    shell: anything(), clipboard: anything(), screen: anything(), safeStorage: anything(),
  };
  return { electron, handlers, ready, sent, dialogState };
}

/**
 * @param {{userData: string, followSetPath?: boolean}} options
 * @returns {Promise<{call(channel, payload?): Promise<any>, channels(): string[], sent: any[]}>}
 */
async function loadMain({ userData, followSetPath = false }) {
  const { electron, handlers, ready, sent, dialogState } = makeElectron(userData, followSetPath);
  const original = Module._load;
  Module._load = function patched(request, parent, isMain) {
    if (request === 'electron') return electron;
    return original.call(this, request, parent, isMain);
  };
  const root = path.join(__dirname, '..', '..');
  const mainPath = path.join(root, 'main.js');
  for (const key of Object.keys(require.cache)) {
    if (key.startsWith(path.join(root, 'lib') + path.sep) || key === mainPath) delete require.cache[key];
  }
  try {
    require(mainPath);
    for (const callback of ready) await callback();
  } finally {
    Module._load = original;
  }
  const event = { sender: anything() };
  return {
    channels: () => [...handlers.keys()].sort(),
    call: (channel, payload) => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error(`no handler for ${channel}`);
      return Promise.resolve(handler(event, payload));
    },
    sent,
    /** Make the next folder dialogs answer with this folder (or null to cancel them). */
    chooseFolder: (folder) => { dialogState.openFolder = folder; },
  };
}

module.exports = { loadMain };
