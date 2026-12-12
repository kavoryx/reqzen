// The command registry (step S50): no two commands share a shortcut, menus are built from it per platform, and the
// shortcuts the page handles match the ones saved in preferences.
const test = require('node:test');
const assert = require('node:assert/strict');
const registry = require('../../lib/commands/registry');
const preferences = require('../../lib/preferences');
const { expectSnapshot } = require('../helpers/snapshot');

const STATE_ALL = { requestOpen: true, snapshotLoaded: true, chatEnabled: true };
const STATE_NONE = { requestOpen: false, snapshotLoaded: false, chatEnabled: false };

test('no two commands share a shortcut on any platform (default shortcuts)', () => {
  for (const platform of ['mac', 'win', 'linux']) assert.deepEqual(registry.findConflicts(platform, null), [], platform);
});

test('the conflict check finds a duplicate, however it is spelled', () => {
  // The user gives Settings the same keys as the command palette.
  const conflicts = registry.findConflicts('win', { settings: 'Mod+K' });
  assert.equal(conflicts.length, 1);
  assert.deepEqual(conflicts[0].ids.sort(), ['app.settings', 'palette.toggle']);
  // Mod and Ctrl are the same key on Windows but different keys on macOS.
  assert.equal(registry.findConflicts('win', { find: 'Ctrl+K' }).length, 1);
  assert.equal(registry.findConflicts('mac', { find: 'Ctrl+K' }).length, 0);
  // Modifier order and letter case do not hide a clash.
  assert.equal(registry.findConflicts('mac', { find: 'Shift+Mod+r' }).length, 1); // Force Reload
});

test('ids are unique, every menu entry exists, and every command in a menu has a label', () => {
  const ids = registry.COMMANDS.map((command) => command.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const layout of [registry.MENU_LAYOUT.mac, registry.MENU_LAYOUT.win]) {
    for (const menu of layout) for (const id of menu.items) if (id !== '-') assert.ok(registry.byId.has(id), id);
  }
  for (const command of registry.COMMANDS) assert.ok(command.label && command.label.length > 1, command.id);
});

test('shortcuts the user can change default to the saved defaults, and every saved shortcut is a registry command', () => {
  const byPref = new Map(registry.COMMANDS.filter((command) => command.pref).map((command) => [command.pref, command]));
  assert.deepEqual([...byPref.keys()].sort(), Object.keys(preferences.DEFAULTS.shortcuts).sort());
  for (const [pref, command] of byPref) assert.equal(registry.resolveAccelerator(command, 'win', null), preferences.DEFAULTS.shortcuts[pref], pref);
});

test('the user\'s own shortcut replaces the default in the menu and the shown text', () => {
  const find = registry.byId.get('find.open');
  assert.equal(registry.resolveAccelerator(find, 'mac', { find: 'Mod+Shift+F' }), 'Mod+Shift+F');
  const menu = registry.describeTemplate(registry.buildMenuTemplate({ platform: 'mac', shortcuts: { find: 'Mod+Shift+F' }, state: STATE_ALL, run() {} }));
  assert.ok(menu.flatMap((entry) => entry.items).some((item) => item.startsWith('find.open') && item.includes('[CmdOrCtrl+Shift+F]')));
});

test('Settings opens with Command-comma on macOS and Ctrl-comma on Windows, from both the menu and the page', () => {
  const settings = registry.byId.get('app.settings');
  assert.equal(registry.toElectronAccelerator(registry.resolveAccelerator(settings, 'mac', null)), 'CmdOrCtrl+,');
  assert.equal(registry.displayAccelerator('Mod+,', 'mac'), '⌘ ,');
  assert.equal(registry.displayAccelerator('Mod+,', 'win'), 'Ctrl+,');
  for (const platform of ['mac', 'win']) {
    let sent = null;
    const template = registry.buildMenuTemplate({ platform, shortcuts: null, state: STATE_ALL, run: (id) => { sent = id; } });
    const item = template.flatMap((menu) => menu.submenu).find((entry) => entry.id === 'app.settings');
    assert.ok(item, platform);
    assert.equal(item.accelerator, 'CmdOrCtrl+,');
    item.click();
    assert.equal(sent, 'app.settings');
  }
});

test('menu items follow the state of the app', () => {
  const find = (template, id) => template.flatMap((menu) => menu.submenu).find((entry) => entry.id === id);
  const none = registry.buildMenuTemplate({ platform: 'win', shortcuts: null, state: STATE_NONE, run() {} });
  const all = registry.buildMenuTemplate({ platform: 'win', shortcuts: null, state: STATE_ALL, run() {} });
  for (const id of ['request.send', 'snapshot.remove', 'chat.toggle']) {
    assert.equal(find(none, id).enabled, false, `${id} is off with nothing open`);
    assert.equal(find(all, id).enabled, true, `${id} is on when it can run`);
  }
  assert.equal(find(none, 'request.new').enabled, true);
});

test('keys the page handles are shown in the menu but not registered twice', () => {
  const template = registry.buildMenuTemplate({ platform: 'win', shortcuts: null, state: STATE_ALL, run() {} });
  const items = template.flatMap((menu) => menu.submenu);
  for (const id of ['palette.toggle', 'app.settings', 'find.open', 'snapshot.open', 'request.new', 'request.send']) {
    assert.equal(items.find((entry) => entry.id === id).registerAccelerator, false, id);
  }
  assert.equal(items.find((entry) => entry.id === 'window.close').registerAccelerator, undefined);
});

test('the renderer list holds no platform roles and shows each shortcut in the platform\'s own style', () => {
  const mac = registry.listForRenderer('mac', null, STATE_ALL);
  const win = registry.listForRenderer('win', null, STATE_ALL);
  assert.ok(mac.every((command) => !command.id.startsWith('edit.') && command.id !== 'app.quit'));
  assert.equal(mac.find((command) => command.id === 'palette.toggle').keys, '⌘ K');
  assert.equal(win.find((command) => command.id === 'palette.toggle').keys, 'Ctrl+K');
  assert.equal(mac.find((command) => command.id === 'request.send').keys, '⌘ ↵');
  assert.equal(win.find((command) => command.id === 'nav.home').keys, 'Alt+←');
});

test('menu structure per platform is pinned', () => {
  for (const platform of ['mac', 'win']) {
    expectSnapshot(`menu-${platform}`, registry.describeTemplate(registry.buildMenuTemplate({ platform, shortcuts: null, state: STATE_ALL, run() {} })));
  }
  expectSnapshot('menu-win-nothing-open', registry.describeTemplate(registry.buildMenuTemplate({ platform: 'win', shortcuts: null, state: STATE_NONE, run() {} })));
});
