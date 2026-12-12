// Settings (preferences) behaviour: a saved value round-trips, damaged input falls back to defaults, out-of-range values are clamped.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const preferences = require('../../lib/preferences');
const { expectSnapshot } = require('../helpers/snapshot');

function file(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prefs-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'preferences.json');
}

test('non-default settings survive save and load', (t) => {
  const f = file(t);
  const wanted = {
    ...preferences.DEFAULTS, mode: 'dark', palette: 'teal', wrapText: true, textScale: 110, showHeaderParameters: true,
    useAccessTokenByDefault: false, requestHistory: { mode: 'session', retentionDays: 30, maxEntries: 200, restoreLastExecution: false },
    sidebar: { favouritesCollapsed: true, recentCollapsed: false },
  };
  preferences.save(f, wanted);
  const loaded = preferences.load(f);
  for (const key of ['mode', 'palette', 'wrapText', 'textScale', 'showHeaderParameters', 'useAccessTokenByDefault', 'requestHistory', 'sidebar']) {
    assert.deepEqual(loaded[key], wanted[key], key);
  }
  expectSnapshot('characterisation/settings-roundtrip', loaded);
});

test('damaged or missing files give defaults, and bad values are replaced one by one', (t) => {
  const f = file(t);
  assert.deepEqual(preferences.load(f), { ...preferences.DEFAULTS });
  fs.writeFileSync(f, '{not json');
  assert.deepEqual(preferences.load(f), { ...preferences.DEFAULTS });
  const cleaned = preferences.sanitize({ mode: 'neon', palette: 'teal', textScale: 999, requestHistory: { retentionDays: 0, maxEntries: 5 } });
  assert.equal(cleaned.mode, preferences.DEFAULTS.mode);
  assert.equal(cleaned.palette, 'teal');
  assert.equal(cleaned.textScale, preferences.DEFAULTS.textScale);
  assert.equal(cleaned.requestHistory.retentionDays, preferences.DEFAULTS.requestHistory.retentionDays);
  assert.equal(cleaned.requestHistory.maxEntries, preferences.DEFAULTS.requestHistory.maxEntries);
});
