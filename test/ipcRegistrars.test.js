// Structure of the main process after the split (step S03): main.js only boots the app, and every IPC area is a registrar.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const mainText = fs.readFileSync(path.join(root, 'main.js'), 'utf8');

test('main.js stays small and registers no handlers itself', () => {
  assert.ok(mainText.split('\n').length < 300, 'main.js should stay under 300 lines');
  assert.equal(/ipcMain\.handle\(/.test(mainText), false);
});

test('every file in lib/ipc is listed in the registry and exports a register function', () => {
  const registry = require('../lib/ipc');
  const files = fs.readdirSync(path.join(root, 'lib', 'ipc')).filter((n) => n.endsWith('.js') && n !== 'index.js' && n !== 'validate.js').map((n) => n.replace(/\.js$/, ''));
  assert.deepEqual([...registry.AREAS].sort(), files.sort());
  for (const name of files) assert.equal(typeof require(`../lib/ipc/${name}`), 'function', `${name} exports register(ctx)`);
});

test('registrars share state only through the ctx object (no module-level mutable state)', () => {
  for (const name of fs.readdirSync(path.join(root, 'lib', 'ipc'))) {
    if (!name.endsWith('.js') || name === 'index.js' || name === 'validate.js') continue;
    const text = fs.readFileSync(path.join(root, 'lib', 'ipc', name), 'utf8');
    const body = text.slice(text.indexOf('module.exports'));
    assert.equal(/^(let|var) /m.test(text.slice(0, text.indexOf('module.exports'))), false, `${name} has module-level let/var`);
    assert.ok(body.startsWith('module.exports = function register(ctx)'), `${name} exports register(ctx)`);
  }
});
