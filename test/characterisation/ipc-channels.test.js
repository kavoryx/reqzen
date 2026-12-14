// Locks the renderer-facing IPC surface: every channel registered in the main process and every wrapper in the preload
// bridge. Renaming or removing a channel (for example while splitting main.js) fails here until the snapshot is updated on purpose.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { expectSnapshot } = require('../helpers/snapshot');

const root = path.join(__dirname, '..', '..');

/** Channel names registered anywhere under main.js and lib/ipc/ (after the split the handlers move there). */
function handlerChannels() {
  const files = [path.join(root, 'main.js')];
  const ipcDir = path.join(root, 'lib', 'ipc');
  if (fs.existsSync(ipcDir)) {
    for (const name of fs.readdirSync(ipcDir)) if (name.endsWith('.js')) files.push(path.join(ipcDir, name));
  }
  const names = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(/ipcMain\.handle\(\s*['"]([^'"]+)['"]/g)) names.push(match[1]);
  }
  return names;
}

function preloadChannels() {
  const text = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
  return [...text.matchAll(/ipcRenderer\.invoke\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
}

test('the set of registered IPC channels is unchanged', () => {
  const handlers = handlerChannels();
  assert.equal(new Set(handlers).size, handlers.length, 'a channel is registered twice');
  expectSnapshot('characterisation/ipc-handlers', handlers.slice().sort());
});

test('the set of preload wrappers is unchanged', () => {
  const wrappers = preloadChannels();
  assert.equal(new Set(wrappers).size, wrappers.length, 'a wrapper is declared twice');
  expectSnapshot('characterisation/ipc-preload', wrappers.slice().sort());
});

test('every preload wrapper has a registered handler', () => {
  const handlers = new Set(handlerChannels());
  const missing = preloadChannels().filter((name) => !handlers.has(name));
  assert.deepEqual(missing, []);
});
