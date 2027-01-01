const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const prefs = require('../lib/preferences');

test('unknown values fall back to the defaults', () => {
  assert.deepEqual(prefs.sanitize({ mode: 'neon', palette: 'teal' }), { mode: 'system', palette: 'teal', density: 'comfortable', wrapText: false, columnWidths: null, graphqlGuards: prefs.DEFAULTS.graphqlGuards, maxOpenTabs: 20, scanMode: 'automatic', rescanMode: 'keep', textScale: 100, shortcuts: prefs.SHORTCUTS, acceptAllIncompleteContracts: false, acceptedIncompleteServices: [], showHeaderParameters: false, useAccessTokenByDefault: true, notifyWhenDone: true, restoreLastSession: true, apiSearch: prefs.SEARCH_DEFAULTS, requestHistory: prefs.DEFAULTS.requestHistory, sidebar: prefs.DEFAULTS.sidebar, settingsOrder: prefs.SETTINGS_SECTIONS });
  assert.deepEqual(prefs.sanitize(null), prefs.DEFAULTS);
});

test('density keeps only its two values and defaults to comfortable', () => {
  assert.equal(prefs.DEFAULTS.density, 'comfortable');
  assert.deepEqual(prefs.DENSITIES, ['comfortable', 'compact']);
  assert.equal(prefs.sanitize({ density: 'compact' }).density, 'compact');
  for (const bad of ['tight', '', null, 5, ['compact']]) assert.equal(prefs.sanitize({ density: bad }).density, 'comfortable');
});

test('a missing or damaged file loads as the defaults, and a saved choice round-trips', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-'));
  const file = path.join(dir, 'preferences.json');
  assert.deepEqual(prefs.load(file), prefs.DEFAULTS);
  fs.writeFileSync(file, '{oops');
  assert.deepEqual(prefs.load(file), prefs.DEFAULTS);
  prefs.save(file, { mode: 'dark', palette: 'violet', textScale: 130 });
  assert.deepEqual(prefs.load(file), { mode: 'dark', palette: 'violet', density: 'comfortable', wrapText: false, columnWidths: null, graphqlGuards: prefs.DEFAULTS.graphqlGuards, maxOpenTabs: 20, scanMode: 'automatic', rescanMode: 'keep', textScale: 130, shortcuts: prefs.SHORTCUTS, acceptAllIncompleteContracts: false, acceptedIncompleteServices: [], showHeaderParameters: false, useAccessTokenByDefault: true, notifyWhenDone: true, restoreLastSession: true, apiSearch: prefs.SEARCH_DEFAULTS, requestHistory: prefs.DEFAULTS.requestHistory, sidebar: prefs.DEFAULTS.sidebar, settingsOrder: prefs.SETTINGS_SECTIONS });
  prefs.save(file, { useAccessTokenByDefault: false });
  assert.equal(prefs.load(file).useAccessTokenByDefault, false);
});

test('request history settings validate storage and retention choices', () => {
  assert.deepEqual(prefs.sanitize({
    requestHistory: { mode: 'session', retentionDays: 90, maxEntries: 500, restoreLastExecution: false },
  }).requestHistory, { mode: 'session', retentionDays: 90, maxEntries: 500, restoreLastExecution: false });
  assert.deepEqual(prefs.sanitize({
    requestHistory: { mode: 'cloud', retentionDays: 0, maxEntries: 999999 },
  }).requestHistory, prefs.DEFAULTS.requestHistory);
  assert.equal(prefs.sanitize({}).requestHistory.restoreLastExecution, true);
});

test('sidebar sections collapse independently', () => {
  assert.deepEqual(prefs.sanitizeSidebar({ favouritesCollapsed: true, recentCollapsed: false }), {
    favouritesCollapsed: true, recentCollapsed: false,
  });
  assert.deepEqual(prefs.sanitizeSidebar({ favouritesCollapsed: 'yes' }), prefs.DEFAULTS.sidebar);
});

test('text size accepts only supported increments and bounds', () => {
  for (const value of [80, 100, 150]) assert.equal(prefs.sanitize({ textScale: value }).textScale, value);
  for (const value of [70, 160, 105, '120', null]) assert.equal(prefs.sanitize({ textScale: value }).textScale, 100);
});

test('wrap text and column widths are kept only when they are valid', () => {
  assert.equal(prefs.sanitize({ wrapText: true }).wrapText, true);
  assert.equal(prefs.sanitize({ wrapText: 'yes' }).wrapText, false);
  assert.deepEqual(prefs.sanitize({ columnWidths: [120, 400, 200, 260, 90] }).columnWidths, [120, 400, 200, 260, 90]);
  assert.equal(prefs.sanitize({ columnWidths: [120, 400] }).columnWidths, null, 'the wrong number of columns is refused');
  assert.equal(prefs.sanitize({ columnWidths: [120, 5000, 200, 260, 90] }).columnWidths, null, 'a width out of range is refused');
});

test('access-token use is enabled by default and can be disabled explicitly', () => {
  assert.equal(prefs.sanitize({}).useAccessTokenByDefault, true);
  assert.equal(prefs.sanitize({ useAccessTokenByDefault: true }).useAccessTokenByDefault, true);
  assert.equal(prefs.sanitize({ useAccessTokenByDefault: false }).useAccessTokenByDefault, false);
  assert.equal(prefs.sanitize({ useAccessTokenByDefault: 'true' }).useAccessTokenByDefault, true);
});

test('shortcut and contract approval preferences are sanitized', () => {
  const value = prefs.sanitize({
    shortcuts: { command: 'Ctrl+Shift+P', send: 'Ctrl+Ctrl+Enter', find: 'totally-invalid' },
    acceptAllIncompleteContracts: true,
    acceptedIncompleteServices: ['Orders', '', 'Orders', 3],
  });

  test('header parameter visibility is disabled unless explicitly enabled', () => {
    assert.equal(prefs.sanitize({}).showHeaderParameters, false);
    assert.equal(prefs.sanitize({ showHeaderParameters: true }).showHeaderParameters, true);
    assert.equal(prefs.sanitize({ showHeaderParameters: 'true' }).showHeaderParameters, false);
  });
  assert.equal(value.shortcuts.command, 'Ctrl+Shift+P');
  assert.equal(value.shortcuts.send, prefs.SHORTCUTS.send);
  assert.equal(value.shortcuts.find, prefs.SHORTCUTS.find);
  assert.equal(value.acceptAllIncompleteContracts, true);
  assert.deepEqual(value.acceptedIncompleteServices, ['Orders']);
});

test('settings section order accepts complete permutations and rejects invalid orders', () => {
  const reordered = [...prefs.SETTINGS_SECTIONS].reverse();
  assert.deepEqual(prefs.sanitizeSettingsOrder(reordered), reordered);
  assert.deepEqual(prefs.sanitizeSettingsOrder(['appearance']), prefs.SETTINGS_SECTIONS);
  assert.deepEqual(prefs.sanitizeSettingsOrder([...prefs.SETTINGS_SECTIONS.slice(1), 'appearance', 'appearance']), prefs.SETTINGS_SECTIONS);
});

test('API search settings retain editable guidance and migrate legacy alias groups', () => {
  assert.deepEqual(prefs.sanitize({
    apiSearch: {
      instructions: '  Prefer collection endpoints.\nitem, resource  ',
    },
  }).apiSearch, {
    instructions: '  Prefer collection endpoints.\nitem, resource  ',
  });
  const value = prefs.sanitize({
    apiSearch: {
      enforceIntent: false,
      strictEntity: true,
      distinguishGetAll: false,
      entityGroups: ['  virtual machine, vm, invvm ', '', 4, 'virtual machine, vm, invvm'],
    },
  });
  assert.deepEqual(value.apiSearch, {
    instructions: `${prefs.SEARCH_INSTRUCTIONS}\nvirtual machine, vm, invvm`,
  });
});

test('the open tabs limit is a whole number from 2 to 50 and defaults to 20', () => {
  assert.equal(prefs.DEFAULTS.maxOpenTabs, 20);
  assert.equal(prefs.sanitize({}).maxOpenTabs, 20);
  assert.equal(prefs.sanitize({ maxOpenTabs: 2 }).maxOpenTabs, 2);
  assert.equal(prefs.sanitize({ maxOpenTabs: 50 }).maxOpenTabs, 50);
  for (const bad of [1, 51, 12.5, '30', null, -3, NaN]) assert.equal(prefs.sanitize({ maxOpenTabs: bad }).maxOpenTabs, 20);
});
