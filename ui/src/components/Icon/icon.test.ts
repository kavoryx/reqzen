import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Icon, ICON_NAMES } from './index.tsx';
import { ICONS } from './icons.ts';

test('every icon id renders an svg with currentColor geometry, a 16 grid and no hard-coded colour', () => {
  assert.ok(ICON_NAMES.length >= 40);
  for (const name of ICON_NAMES) {
    const html = renderToStaticMarkup(h(Icon, { name }));
    assert.match(html, /^<svg /, name);
    assert.match(html, /viewBox="0 0 16 16"/, name);
    assert.match(html, /<path /, name);
    assert.doesNotMatch(html, /#[0-9a-f]{3,6}|rgb\(|stroke="|fill="(?!none)/i, `${name} must not hard-code a colour`);
    const shape: { stroke?: string; fill?: string } = ICONS[name];
    assert.ok(shape.stroke || shape.fill, `${name} has no geometry`);
    for (const d of [shape.stroke, shape.fill]) if (d) assert.match(d, /^[MmLlHhVvCcSsQqTtAaZz0-9 .,-]+$/, `${name} has an unexpected path character`);
  }
});

test('an icon is decorative unless it has a label, and a labelled icon is an img with that name', () => {
  const decorative = renderToStaticMarkup(h(Icon, { name: 'search' }));
  assert.match(decorative, /aria-hidden="true"/);
  assert.match(decorative, /focusable="false"/);
  assert.doesNotMatch(decorative, /role=|aria-label=/);
  const named = renderToStaticMarkup(h(Icon, { name: 'lock', label: 'Needs a permission' }));
  assert.match(named, /role="img"/);
  assert.match(named, /aria-label="Needs a permission"/);
  assert.doesNotMatch(named, /aria-hidden/);
});

test('size defaults to 16 and can be 20; the class names carry the icon id for styling', () => {
  assert.match(renderToStaticMarkup(h(Icon, { name: 'home' })), /width="16" height="16"/);
  assert.match(renderToStaticMarkup(h(Icon, { name: 'home', size: 20 })), /width="20" height="20"/);
  assert.match(renderToStaticMarkup(h(Icon, { name: 'home', className: 'x' })), /class="icon icon-home x"/);
});

test('both platform variants exist in the stylesheet and differ in line style', () => {
  const css = readFileSync(join(process.cwd(), 'ui/src/styles/icon.css'), 'utf8');
  assert.match(css, /\.icon-stroke \{[^}]*stroke-width: 1\.5[^}]*stroke-linecap: round/);
  assert.match(css, /:root\[data-platform="win"\] \.icon-stroke \{[^}]*stroke-width: 1\.25[^}]*stroke-linecap: square/);
  assert.match(css, /currentColor/);
});

const here = join(process.cwd(), 'ui/src') + '/';
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (['.ts', '.tsx'].includes(extname(full)) && !/\.test\.tsx?$/.test(full)) out.push(full);
  }
  return out;
}
/** Key names are allowed because they name a keyboard key, not an icon. */
const KEY_NAMES = new Set(['⌘', '⌥', '⌃', '⇧', '↑', '↓', '←', '→', '↵']);
function isIconGlyph(ch: string): boolean {
  const cp = ch.codePointAt(0) as number;
  if (KEY_NAMES.has(ch)) return false;
  return (cp >= 0x1f000 && cp <= 0x1faff)
    || (cp >= 0x2190 && cp <= 0x21ff)
    || (cp >= 0x2300 && cp <= 0x23ff)
    || (cp >= 0x25a0 && cp <= 0x25ff)
    || (cp >= 0x2600 && cp <= 0x27bf)
    || (cp >= 0x2800 && cp <= 0x28ff)
    || (cp >= 0x2900 && cp <= 0x2bff)
    || cp === 0xff0b || cp === 0x22ee || cp === 0xd7 || cp === 0x2212;
}
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

test('no glyph, dingbat or emoji icons remain in UI source (key names and spaced breadcrumb separators are allowed)', () => {
  const offenders: string[] = [];
  for (const file of walk(here)) {
    stripComments(readFileSync(file, 'utf8')).split('\n').forEach((line, index) => {
      const cleaned = line.replace(/ [‹›] /g, ' ');
      for (const ch of cleaned) if (isIconGlyph(ch) || ch === '‹' || ch === '›') offenders.push(`${file.replace(here, '')}:${index + 1} ${ch}`);
    });
  }
  assert.deepEqual(offenders, []);
});
