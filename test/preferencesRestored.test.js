// A saved setting must come back after a restart. The window rebuilds its preferences key by key when it starts, so a setting that is
// added to the list of preferences but not to that rebuild shows its default after a restart and is overwritten by the next save.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('every preference of the window is restored when the app starts', () => {
  const types = read('ui/src/types/ui.ts');
  const keys = [...(/export interface Preferences\s*\{([\s\S]*?)\n\}/.exec(types)[1]).matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]);
  assert.ok(keys.length > 20, 'the Preferences type was found');
  const app = read('ui/src/App.tsx');
  const start = app.indexOf('setPreferences({\n          mode,');
  assert.ok(start > 0, 'the restore block was found');
  const block = app.slice(start, app.indexOf('});', start));
  const restored = new Set([...block.matchAll(/^ {10}(\w+)[:,]/gm)].map((m) => m[1]));
  assert.deepEqual(keys.filter((key) => !restored.has(key)), [], 'preferences that are not restored at start');
});

test('the main process keeps every preference the window lists', () => {
  const types = read('ui/src/types/ui.ts');
  const keys = [...(/export interface Preferences\s*\{([\s\S]*?)\n\}/.exec(types)[1]).matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]);
  const { DEFAULTS } = require('../lib/preferences');
  assert.deepEqual(keys.filter((key) => !(key in DEFAULTS)), []);
});
