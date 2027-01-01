// "Why?" on an error message: the button was squeezed into the round 24px close-button style (its text clipped and
// overlapped by the close button), and the Help dialog it opens was drawn behind the dialog the message came from.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const tabs = fs.readFileSync(path.join(here, 'tabs.css'), 'utf8');
const dialogs = fs.readFileSync(path.join(here, 'dialogs.css'), 'utf8');
const overlays = fs.readFileSync(path.join(here, 'overlays.css'), 'utf8');
const rule = (css: string, start: string) => css.split('\n').find((line) => line.startsWith(start)) || '';

test('the Why? button keeps its natural size inside the toast', () => {
  const action = rule(tabs, '.toast .toast-action {');
  assert.match(action, /width:\s*auto/);
  assert.match(action, /height:\s*auto/);
  assert.match(action, /white-space:\s*nowrap/);
  // It must be more specific than the round close-button rule it overrides.
  assert.match(rule(overlays, '.toast button {'), /width:\s*24px/);
});

test('the Help dialog is drawn above the dialog it was opened from', () => {
  const scrimZ = Number(/\.dialog-scrim, [^{]*\{[^}]*z-index:\s*(\d+)/.exec(rule(dialogs, '.dialog-scrim, '))?.[1]);
  const helpZ = Number(/:has\(\.help-panel\)\s*\{\s*z-index:\s*(\d+)/.exec(dialogs)?.[1]);
  assert.ok(scrimZ > 0 && helpZ > scrimZ, `help ${helpZ} must be above dialogs ${scrimZ}`);
});
