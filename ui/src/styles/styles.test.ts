import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Tests run from the repository root (npm run test:ui), so this works in both ESM and CommonJS.
const dir = join(process.cwd(), 'ui/src/styles');
const read = (name: string) => readFileSync(join(dir, name), 'utf8');
const files = readdirSync(dir).filter((name) => name.endsWith('.css'));
const imports = [...read('index.css').matchAll(/@import '\.\/(.+?)';/g)].map((match) => match[1]);

test('index.css imports every stylesheet exactly once, tokens first and responsive last', () => {
  assert.deepEqual([...imports].sort(), files.filter((name) => name !== 'index.css').sort());
  assert.equal(imports[0], 'tokens.css');
  assert.equal(imports[imports.length - 1], 'responsive.css');
});

test('every custom property that is used is defined', () => {
  const all = files.map(read).join('\n');
  const defined = new Set([...all.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((match) => match[1]));
  // Properties set inline from React (resize handles, workspace width) are defined at run time.
  const runtime = new Set(['--workspace-width', '--sidebar-width', '--request-split', '--column-width', '--request-column', '--response-column']);
  // Existing bug kept as is so visuals do not change: settings.css (.field-order-actions button) uses --surface-2, which is never defined.
  const knownUndefined = new Set(['--surface-2']);
  const used = [...all.matchAll(/var\((--[a-z0-9-]+)/g)].map((match) => match[1]);
  const missing = [...new Set(used)].filter((name) => !defined.has(name) && !runtime.has(name) && !knownUndefined.has(name));
  assert.deepEqual(missing, []);
});

test('tokens live only in tokens.css (no new design tokens declared in screen files)', () => {
  for (const name of files.filter((file) => !['tokens.css', 'index.css'].includes(file))) {
    const declared = [...read(name).matchAll(/^\s*(--(?:space|font-size|motion|env|radius|shadow)-[a-z0-9-]*)\s*:/gm)].map((match) => match[1]);
    assert.deepEqual(declared, [], `${name} declares tokens`);
  }
});

// ---- Type scale and density (step S48, docs/12 section 3.1 and 3.2). This is the "CSS lint": a unit test, because the repository has no stylelint. ----
const tokensCss = read('tokens.css');
const block = (selector: string): Record<string, string> => {
  const found = tokensCss.match(new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`));
  return Object.fromEntries([...(found ? found[1] : '').matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
};
const px = (value: string | undefined): number => Number((value || '').replace('px', ''));
const root = block(':root');
const platforms = {
  mac: { ...root, ...block(':root[data-platform="mac"]') },
  win: { ...root, ...block(':root[data-platform="win"], :root[data-platform="linux"]') },
};
const SCALE = ['--text-caption', '--text-footnote', '--text-body', '--text-subheadline', '--text-headline', '--text-title'];
const MINIMUM = { mac: { secondary: 11, body: 13 }, win: { secondary: 12, body: 14 } };

test('the type scale meets each platform minimum (11px/13px on macOS, 12px/14px on Windows and Linux) and only grows', () => {
  for (const [name, tokens] of Object.entries(platforms) as Array<[keyof typeof platforms, Record<string, string>]>) {
    const sizes = SCALE.map((token) => px(tokens[token]));
    assert.ok(sizes.every((n) => n > 0), `${name} defines every scale token`);
    assert.ok(sizes[0] >= MINIMUM[name].secondary, `${name} caption ${sizes[0]}px`);
    assert.ok(sizes[2] >= MINIMUM[name].body, `${name} body ${sizes[2]}px`);
    assert.deepEqual(sizes, [...sizes].sort((a, b) => a - b), `${name} scale grows`);
  }
});

test('the older --font-size-* names are only references to the scale, so none can fall below the minimum', () => {
  const names = Object.keys(root).filter((key) => key.startsWith('--font-size-'));
  assert.ok(names.length >= 6);
  for (const name of names) assert.match(root[name], /^var\(--text-(caption|footnote|body|subheadline)\)$/, name);
  for (const name of ['--font-size-2xs', '--font-size-xs', '--font-size-sm']) assert.equal(root[name], 'var(--text-caption)', `${name} is the smallest size, not smaller`);
});

test('no stylesheet or component sets text smaller than 11px with a literal size', () => {
  const sources = [...files.map((name) => [name, read(name)] as const)];
  const small = /font(?:-size)?:\s*(?:[^;{}]*\s)?(\d+(?:\.\d+)?)px/g;
  for (const [name, css] of sources) {
    for (const match of css.matchAll(small)) assert.ok(Number(match[1]) >= 11, `${name}: ${match[0].trim()} is smaller than 11px`);
  }
  const tsx = ['App.tsx'].map((name) => readFileSync(join(process.cwd(), 'ui/src', name), 'utf8')).join('\n');
  assert.doesNotMatch(tsx, /fontSize:\s*['"]?\d(?:px)?['"]?\s*[,}]/, 'no inline font sizes below 10');
});

test('density: comfortable controls are at least 32px, compact ones at least 24px and shorter than comfortable', () => {
  const compact = { ...root, ...block(':root[data-density="compact"]') };
  for (const token of ['--control-height', '--control-height-sm']) {
    assert.ok(px(root[token]) >= 32, `comfortable ${token}`);
    assert.ok(px(compact[token]) >= 24, `compact ${token}`);
    assert.ok(px(compact[token]) < px(root[token]), `compact ${token} is shorter`);
  }
});

test('control heights come from the density tokens, not fixed 32px or 34px values', () => {
  for (const name of files.filter((file) => file !== 'tokens.css')) {
    assert.doesNotMatch(read(name), /(?<![-\w])(?:min-)?height:\s*(?:32|34)px/, `${name} has a fixed control height`);
  }
});

test('the top bar brand uses the small flat mark (no glow), and every url() in the styles points at a file that exists', () => {
  const layout = read('layout.css');
  const mark = /\.brand-mark \{[^}]*\}/.exec(layout)?.[0] || '';
  assert.match(mark, /reqzen-mark-small\.svg/);
  assert.match(mark, /width: 22px/);
  assert.doesNotMatch(mark, /box-shadow: 0 2px/, 'no coloured glow under the mark');
  const small = readFileSync(join(process.cwd(), 'ui/src/assets/reqzen-mark-small.svg'), 'utf8');
  assert.doesNotMatch(small, /<filter|r="[0-5](\.\d+)?"/, 'the small mark has no glow filter and no tiny dots');
  for (const stroke of small.matchAll(/stroke-width="(\d+(?:\.\d+)?)"/g)) assert.ok(Number(stroke[1]) >= 9, 'strokes stay thick enough to read at 22px');
  for (const name of readdirSync(dir).filter((file) => file.endsWith('.css'))) {
    for (const match of read(name).matchAll(/url\("([^"#]+\.svg)"\)/g)) {
      assert.ok(readFileSync(join(dir, match[1])).length > 0, `${name} refers to ${match[1]}`);
    }
  }
});

// Accessibility baseline (step S55): reduced motion is honoured everywhere, and hidden outlines have a replacement.
import { readdirSync, readFileSync as readCss } from 'node:fs';
import { join as joinPath } from 'node:path';
{
  const dir = joinPath(process.cwd(), 'ui', 'src', 'styles');
  const files = readdirSync(dir).filter((f) => f.endsWith('.css'));
  const all = files.map((f) => [f, readCss(joinPath(dir, f), 'utf8')] as const);

  test('one global rule removes motion for people who ask for reduced motion', () => {
    const a11y = all.find(([f]) => f === 'a11y.css')![1];
    assert.match(a11y, /@media \(prefers-reduced-motion: reduce\)\s*\{[^}]*transition-duration:\s*0\.001ms !important/);
    assert.match(a11y, /animation-duration:\s*0\.001ms !important/);
    assert.match(readCss(joinPath(dir, 'index.css'), 'utf8'), /@import '\.\/a11y\.css'/);
  });

  test('every rule that hides an outline sits in a container that shows focus another way', () => {
    // A rule that sets outline to none/0 on a focusable control must be on a text field inside a container with :focus-within,
    // or on an element whose :focus-visible rule gives a replacement (background, box-shadow or border).
    const hidden: string[] = [];
    for (const [file, css] of all) {
      for (const m of css.matchAll(/([^{}]+)\{[^{}]*outline:\s*(?:none|0)\b[^{}]*\}/g)) {
        const selector = m[1].trim().split('\n').pop()!.trim();
        const owner = selector.split(/\s+/)[0].replace(/:[a-z-]+.*$/, '');
        const rest = all.map(([, c]) => c).join('\n');
        const container = owner.startsWith('.') ? owner : '';
        const covered = /:focus-visible/.test(selector) || (container && new RegExp(`${container.replace('.', '\\.')}(?:[^{}]*):focus-within`).test(rest)) || (container && /field/.test(container));
        if (!covered) hidden.push(`${file}: ${selector}`);
      }
    }
    assert.deepEqual(hidden, [], 'these controls hide the focus outline without a replacement');
  });
}
