const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { build } = require('../scripts/keyboard-map');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('docs/KEYBOARD-MAP.md is current: regenerate with `node scripts/keyboard-map.js --write`', () => {
  assert.equal(read('docs/KEYBOARD-MAP.md'), build());
});

test('every command that has a shortcut appears in the map with both platforms', () => {
  const registry = require('../lib/commands/registry');
  const text = read('docs/KEYBOARD-MAP.md');
  for (const c of registry.listForRenderer('mac', null, {})) {
    if (c.keys) assert.ok(text.includes(c.keys), `${c.id} (${c.keys}) is missing`);
  }
  for (const c of registry.listForRenderer('win', null, {})) {
    if (c.keys) assert.ok(text.includes(c.keys), `${c.id} (${c.keys}) is missing for Windows`);
  }
});

test('the screen keys the map promises are still handled in the source', () => {
  assert.match(read('ui/src/components/Dialog.tsx'), /event\.key === 'Tab'/, 'dialogs keep focus inside');
  assert.match(read('ui/src/components/Dialog.tsx'), /Escape/, 'dialogs close with Esc');
  assert.match(read('ui/src/screens/Settings/index.tsx'), /event\.key !== '\/'/, 'Settings: / focuses the search');
  assert.match(read('ui/src/screens/Settings/index.tsx'), /Alt \+ ↑ or Alt \+ ↓|altKey/, 'Settings: Alt+arrows reorder sections');
  assert.match(read('ui/src/screens/Chat/ChatDock.tsx'), /event\.key === 'Enter' && !event\.shiftKey/, 'Chat: Enter sends, Shift+Enter adds a line');
  assert.match(read('ui/src/screens/RequestBuilder/index.tsx'), /ArrowDown/, 'history rows move with the arrows');
  assert.match(read('ui/src/components/ContextMenu/model.ts'), /ArrowDown/, 'menus move with the arrows');
});
