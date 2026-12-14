// Pure helpers moved out of App.tsx (step S04). Code is unchanged; only `export` and imports were added.
import type { Platform } from '../bridge.ts';

// Kept in step with displayAccelerator() in lib/commands/registry.js (step S50); a test compares the two.
const ARROWS: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' };
export const shortcut = (platform: Platform, value: string) => value.split('+').map((key) =>
  key === 'Mod' ? (platform === 'mac' ? '⌘' : 'Ctrl')
    : key === 'Meta' ? (platform === 'mac' ? '⌘' : 'Win')
      : key === 'Ctrl' ? (platform === 'mac' ? '⌃' : 'Ctrl')
        : key === 'Alt' ? (platform === 'mac' ? '⌥' : 'Alt')
          : key === 'Shift' ? (platform === 'mac' ? '⇧' : 'Shift')
            : key === 'Enter' && platform === 'mac' ? '↵'
              : ARROWS[key] || key).join(platform === 'mac' ? ' ' : '+');

export function matchesShortcut(event: KeyboardEvent, value: string): boolean {
  const parts = value.split('+');
  const key = parts.pop()?.toLowerCase();
  if (!key || event.key.toLowerCase() !== key) return false;
  const modifiers = new Set(parts);
  const mod = event.metaKey || event.ctrlKey;
  if (event.metaKey !== modifiers.has('Meta') && !modifiers.has('Mod')) return false;
  if (event.ctrlKey !== modifiers.has('Ctrl') && !modifiers.has('Mod')) return false;
  if (modifiers.has('Mod') && !mod) return false;
  if (event.altKey !== modifiers.has('Alt')) return false;
  if (event.shiftKey !== modifiers.has('Shift')) return false;
  return true;
}

export function shortcutFromKeyboardEvent(event: KeyboardEvent): string | null {
  if (['Control', 'Meta', 'Alt', 'Shift'].includes(event.key)) return null;
  const parts: string[] = [];
  if ((event.metaKey || event.ctrlKey) && event.metaKey !== event.ctrlKey) parts.push('Mod');
  else {
    if (event.metaKey) parts.push('Meta');
    if (event.ctrlKey) parts.push('Ctrl');
  }
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  const key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (!/^(?:[A-Z0-9]|,|Enter)$/.test(key)) return null;
  parts.push(key);
  return parts.join('+');
}
