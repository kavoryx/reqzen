// The "Restored N open requests" notice must sit below the top bar: above it, it landed under the window buttons
// (macOS traffic lights on the left, Windows buttons on the right). Checked on the source, since no window is needed.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const app = fs.readFileSync(path.join(here, '..', 'App.tsx'), 'utf8');
const css = fs.readFileSync(path.join(here, 'tabs.css'), 'utf8');

test('the restore notice is rendered after the top bar, not before it', () => {
  const header = app.indexOf('<header className="topbar">');
  const close = app.indexOf('</header>', header);
  const notice = app.indexOf('className="restore-banner"');
  assert.ok(header > 0 && close > header && notice > 0);
  assert.ok(notice > close, 'the notice comes after </header>');
});

test('the restore notice wraps, stays inside the window and is not a drag area', () => {
  const rule = css.split('\n').find((line) => line.startsWith('.restore-banner {')) || '';
  assert.match(rule, /flex-wrap:\s*wrap/);
  assert.match(rule, /-webkit-app-region:\s*no-drag/);
  assert.doesNotMatch(rule, /position:\s*(fixed|absolute)/);
  assert.match(css, /\.restore-banner > span:first-child\s*\{[^}]*min-width:\s*0/);
});
