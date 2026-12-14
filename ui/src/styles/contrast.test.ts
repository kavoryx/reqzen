import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { contrastRatio, parseHex } from '../lib/contrast.ts';

const css = readFileSync(join(process.cwd(), 'ui', 'src', 'styles', 'tokens.css'), 'utf8');

/** Custom properties declared in the first block whose selector is exactly `selector`. */
function block(selector: string, from = 0): Record<string, string> {
  const start = css.indexOf(`${selector} {`, from);
  assert.ok(start >= 0, `no block for ${selector}`);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/(--[a-z0-9-]+):\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

const PALETTES = ['blue', 'teal', 'violet', 'amber', 'graphite'];
const systemDarkAt = css.indexOf('@media (prefers-color-scheme: dark)');

function theme(name: 'light' | 'dark' | 'system-dark', palette: string) {
  const base = name === 'light' ? block(':root') : name === 'dark' ? block(':root[data-theme="dark"]') : block('  :root[data-theme="system"]', systemDarkAt);
  if (palette === 'blue') return base;
  const sel = name === 'light' ? `:root[data-palette="${palette}"]` : name === 'dark' ? `:root[data-theme="dark"][data-palette="${palette}"]` : `  :root[data-theme="system"][data-palette="${palette}"]`;
  return { ...base, ...block(sel, name === 'system-dark' ? systemDarkAt : 0) };
}

const rgb = (value: string) => { const c = parseHex(value); assert.ok(c, `not a hex colour: ${value}`); return c!; };

for (const name of ['light', 'dark', 'system-dark'] as const) {
  for (const palette of PALETTES) {
    test(`${name} / ${palette}: text reaches 4.5:1 on every surface and the accent is usable`, () => {
      const t = theme(name, palette);
      for (const surface of ['--app-bg', '--surface', '--raised', '--surface-subtle']) {
        for (const text of ['--text', '--muted']) {
          const ratio = contrastRatio(rgb(t[text]), rgb(t[surface]));
          assert.ok(ratio >= 4.5, `${text} on ${surface} is ${ratio.toFixed(2)}:1`);
        }
        const accent = contrastRatio(rgb(t['--accent']), rgb(t[surface]));
        assert.ok(accent >= 4.5, `--accent on ${surface} is ${accent.toFixed(2)}:1 (links and selected labels)`);
      }
      // Status colours carry words, but the words are read as text.
      for (const status of ['--success', '--warn', '--danger']) {
        const ratio = contrastRatio(rgb(t[status]), rgb(t['--surface']));
        assert.ok(ratio >= 4.5, `${status} on --surface is ${ratio.toFixed(2)}:1`);
      }
      // Soft text ("--soft") is used for captions and placeholders: at least the 3:1 large/secondary floor.
      assert.ok(contrastRatio(rgb(t['--soft']), rgb(t['--surface'])) >= 3, '--soft on --surface');
    });
  }
}

// --- Materials: the see-through bars must stay readable on the worst desktop behind them. ---
import { blend } from '../lib/contrast.ts';

const materialsCss = readFileSync(join(process.cwd(), 'ui', 'src', 'styles', 'materials.css'), 'utf8');
const alpha = Number(/--material-alpha:\s*(\d+)%/.exec(materialsCss)?.[1]) / 100;

test('the material alpha is a sane value', () => assert.ok(alpha > 0.5 && alpha < 1, String(alpha)));

// The system draws these materials in the app's own appearance: a light window gets a light material, a dark window a dark one.
// So the realistic worst case is the material at its darkest (light theme, a light grey) or lightest (dark theme, a dark grey). The extreme opposite
// (a light window over a pure-black desktop) is also checked, against the 3:1 floor for large and secondary text.
for (const name of ['light', 'dark', 'system-dark'] as const) {
  for (const palette of PALETTES) {
    test(`${name} / ${palette}: text on the translucent bars stays readable over the worst backdrop`, () => {
      const t = theme(name, palette);
      const light = name === 'light';
      const realistic = light ? [{ r: 255, g: 255, b: 255 }, { r: 160, g: 160, b: 160 }] : [{ r: 0, g: 0, b: 0 }, { r: 96, g: 96, b: 96 }];
      const extreme = light ? { r: 0, g: 0, b: 0 } : { r: 255, g: 255, b: 255 };
      for (const backdrop of realistic) {
        const bar = blend(rgb(t['--surface']), backdrop, alpha);
        for (const text of ['--text', '--muted']) {
          const ratio = contrastRatio(rgb(t[text]), bar);
          assert.ok(ratio >= 4.5, `${text} over backdrop ${JSON.stringify(backdrop)} is ${ratio.toFixed(2)}:1`);
        }
        // The accent marks the selected item with an icon and a bold label (large or non-text), so it needs the 3:1 floor here;
        // it already reaches 4.5:1 on every solid surface (tested above).
        assert.ok(contrastRatio(rgb(t['--accent']), bar) >= 3, `--accent over backdrop ${JSON.stringify(backdrop)}`);
      }
      const bar = blend(rgb(t['--surface']), extreme, alpha);
      for (const text of ['--text', '--muted', '--accent']) assert.ok(contrastRatio(rgb(t[text]), bar) >= 3, `${text} over the extreme backdrop`);
    });
  }
}

test('only the top bar and the sidebar are ever translucent; the work area, dialogs and tables stay solid', () => {
  const translucent = [...materialsCss.matchAll(/([^{}]+)\{[^{}]*(?:color-mix\([^;]*transparent\)|background:\s*transparent)[^{}]*\}/g)].map((m) => m[1]);
  const text = translucent.join(' ');
  for (const solid of ['.main-content', '.dialog', '.request-panel', 'table', '.chat', 'textarea', 'input']) {
    assert.ok(!new RegExp(`${solid.replace('.', '\\.')}(?![-\\w])`).test(text.replace(/:root\[data-material="[a-z]+"\]\s*/g, '')), `${solid} must not be translucent`);
  }
  assert.match(text, /\.topbar/);
  assert.match(text, /\.sidebar/);
});

// Text on a filled accent (primary buttons, active chips, table header) and on the danger badge.
for (const name of ['light', 'dark', 'system-dark'] as const) {
  for (const palette of PALETTES) {
    test(`${name} / ${palette}: text on the filled accent and on the danger fill reaches 4.5:1, also on hover`, () => {
      const t = theme(name, palette);
      for (const fill of ['--accent', '--accent-hover']) {
        const ratio = contrastRatio(rgb(t['--on-accent']), rgb(t[fill]));
        assert.ok(ratio >= 4.5, `--on-accent on ${fill} is ${ratio.toFixed(2)}:1`);
      }
      const danger = contrastRatio(rgb(t['--on-danger']), rgb(t['--danger']));
      assert.ok(danger >= 4.5, `--on-danger on --danger is ${danger.toFixed(2)}:1`);
    });
  }
}
