import test from 'node:test';
import assert from 'node:assert/strict';
import { shortcut, matchesShortcut, shortcutFromKeyboardEvent } from './shortcuts.ts';

const key = (key: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) =>
  ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;

test('shortcut labels follow the platform', () => {
  assert.equal(shortcut('mac', 'Mod+K'), '⌘ K');
  assert.equal(shortcut('win', 'Mod+Shift+K'), 'Ctrl+Shift+K');
  assert.equal(shortcut('mac', 'Alt+Shift+N'), '⌥ ⇧ N');
  assert.equal(shortcut('win', 'Meta+Enter'), 'Win+Enter');
});

test('matchesShortcut: Mod accepts Cmd or Ctrl, other modifiers must match exactly', () => {
  assert.equal(matchesShortcut(key('k', { metaKey: true }), 'Mod+K'), true);
  assert.equal(matchesShortcut(key('k', { ctrlKey: true }), 'Mod+K'), true);
  assert.equal(matchesShortcut(key('k'), 'Mod+K'), false);
  assert.equal(matchesShortcut(key('k', { ctrlKey: true, shiftKey: true }), 'Mod+K'), false);
  assert.equal(matchesShortcut(key('Enter', { ctrlKey: true }), 'Mod+Enter'), true);
  assert.equal(matchesShortcut(key('x', { ctrlKey: true }), 'Mod+K'), false);
  assert.equal(matchesShortcut(key('k', { altKey: true }), 'Alt+K'), true);
  assert.equal(matchesShortcut(key('k'), ''), false);
});

test('shortcutFromKeyboardEvent builds a stored shortcut and rejects unsupported keys', () => {
  assert.equal(shortcutFromKeyboardEvent(key('k', { metaKey: true })), 'Mod+K');
  assert.equal(shortcutFromKeyboardEvent(key('k', { ctrlKey: true, shiftKey: true })), 'Mod+Shift+K');
  assert.equal(shortcutFromKeyboardEvent(key('k', { ctrlKey: true, metaKey: true })), 'Meta+Ctrl+K');
  assert.equal(shortcutFromKeyboardEvent(key('Shift', { shiftKey: true })), null);
  assert.equal(shortcutFromKeyboardEvent(key('F5')), null);
  assert.equal(shortcutFromKeyboardEvent(key(',', { metaKey: true })), 'Mod+,');
  assert.equal(shortcutFromKeyboardEvent(key('Enter', { altKey: true })), 'Alt+Enter');
});

// The page and the main process must show a shortcut the same way (step S50).
import { createRequire } from 'node:module';
test('shortcut() shows every registry accelerator exactly as the main process does, on both platforms', () => {
  const load = createRequire(`${process.cwd()}/package.json`);
  const registry = load('./lib/commands/registry.js') as { COMMANDS: Array<{ id: string }>; resolveAccelerator: (command: unknown, platform: string, shortcuts: null) => string; displayAccelerator: (value: string, platform: string) => string };
  let checked = 0;
  for (const platform of ['mac', 'win'] as const) {
    for (const command of registry.COMMANDS) {
      const accelerator = registry.resolveAccelerator(command, platform, null);
      if (!accelerator) continue;
      assert.equal(shortcut(platform, accelerator), registry.displayAccelerator(accelerator, platform), `${command.id} on ${platform}`);
      checked += 1;
    }
  }
  assert.ok(checked > 40);
});
