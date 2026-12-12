const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { hardenedWebPreferences, isHardened } = require('../../lib/windowSecurity');
const { createSettingsWindowManager, wantsSettingsWindow } = require('../../lib/settingsWindow');
const { createFlags } = require('../../lib/flags');
const { guardWebContents, isOwnUrl } = require('../../lib/externalLinks');

const ROOT = path.join(__dirname, '..', '..');

function fakeBrowserWindow() {
  const made = [];
  class FakeWindow {
    constructor(options) { this.options = options; this.destroyed = false; this.minimized = false; this.sent = []; this.handlers = {}; this.loaded = null; this.webContents = { send: (...a) => this.sent.push(a) }; made.push(this); }
    on(event, fn) { this.handlers[event] = fn; }
    isDestroyed() { return this.destroyed; }
    isMinimized() { return this.minimized; }
    restore() { this.minimized = false; }
    show() { this.shown = true; }
    focus() { this.focused = true; }
    loadFile(file, options) { this.loaded = { file, options }; return Promise.resolve(); }
  }
  return { FakeWindow, made };
}

test('the shared web preferences are locked down, and a weaker set is rejected', () => {
  const prefs = hardenedWebPreferences(ROOT);
  assert.ok(isHardened(prefs));
  assert.equal(prefs.preload, path.join(ROOT, 'preload.js'));
  for (const weaker of [{ contextIsolation: false }, { nodeIntegration: true }, { sandbox: false }, { webSecurity: false }, { nodeIntegrationInWorker: true }, { nodeIntegrationInSubFrames: true }]) {
    assert.ok(!isHardened({ ...prefs, ...weaker }), JSON.stringify(weaker));
  }
  assert.ok(!isHardened({ ...prefs, preload: undefined }));
  assert.ok(!isHardened(null));
});

test('both windows take their web preferences from the one shared definition', () => {
  for (const file of ['lib/window.js', 'lib/settingsWindow.js']) {
    const text = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.match(text, /hardenedWebPreferences\(/, file);
    assert.doesNotMatch(text, /nodeIntegration|contextIsolation|sandbox:/, `${file} must not set its own security options`);
  }
});

test('Settings gets its own window only on macOS with the flag on; the flag is off by default', () => {
  const off = createFlags({ build: 'dev' });
  const on = createFlags({ build: 'dev', overrides: { settingswindow: true } });
  assert.equal(off.isEnabled('settingswindow'), false);
  assert.equal(createFlags({ build: 'release' }).isEnabled('settingswindow'), false);
  assert.equal(wantsSettingsWindow({ platform: 'darwin', flags: off }), false);
  assert.equal(wantsSettingsWindow({ platform: 'darwin', flags: on }), true);
  assert.equal(wantsSettingsWindow({ platform: 'win32', flags: on }), false);
  assert.equal(wantsSettingsWindow({ platform: 'darwin', flags: null }), false);
});

test('the Settings window is hardened, opens once, and is reused and moved to a section', () => {
  const { FakeWindow, made } = fakeBrowserWindow();
  const manager = createSettingsWindowManager({ BrowserWindow: FakeWindow, root: ROOT, platform: 'darwin' });
  const first = manager.open('environments');
  assert.equal(made.length, 1);
  assert.ok(isHardened(first.options.webPreferences));
  assert.equal(first.loaded.options.query.window, 'settings');
  assert.equal(first.loaded.options.query.section, 'environments');
  first.minimized = true;
  const again = manager.open('data');
  assert.equal(again, first);
  assert.equal(made.length, 1);
  assert.equal(first.minimized, false);
  assert.deepEqual(first.sent.at(-1), ['settings:section', 'data']);
  first.handlers.closed();
  assert.equal(manager.current, null);
  manager.open();
  assert.equal(made.length, 2);
});

test('a section name that is not a plain id is replaced, so it cannot reach the page address', () => {
  const { FakeWindow, made } = fakeBrowserWindow();
  const manager = createSettingsWindowManager({ BrowserWindow: FakeWindow, root: ROOT, platform: 'darwin' });
  manager.open('../../etc/passwd?x=1#');
  assert.equal(made[0].loaded.options.query.section, 'appearance');
  manager.open(42);
});

test('the navigation guards that cover every window accept the Settings page address and refuse the rest', () => {
  const page = 'file:///app/renderer/index.html';
  assert.ok(isOwnUrl(`${page}?window=settings&section=data`, page));
  const events = {};
  const blocked = [];
  const contents = { setWindowOpenHandler: (fn) => { events.open = fn; }, on: (name, fn) => { events[name] = fn; } };
  guardWebContents(contents, { appPageUrl: page, shell: { openExternal: async () => undefined }, dialog: { showMessageBox: async () => ({ response: 1 }) }, getParent: () => null });
  assert.equal(events.open({ url: 'https://example.test/' }).action, 'deny');
  const prevent = { preventDefault: () => blocked.push('blocked') };
  events['will-navigate'](prevent, 'https://example.test/');
  events['will-navigate'](prevent, 'file:///etc/hosts');
  assert.equal(blocked.length, 2);
  events['will-navigate'](prevent, `${page}?window=settings`);
  assert.equal(blocked.length, 2);
});
