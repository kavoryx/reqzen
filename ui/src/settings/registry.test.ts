import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { registry } from './registry.ts';

// Tests run from the repository root (npm run test:ui).
const dir = join(process.cwd(), 'ui/src/screens/Settings');
const source = readdirSync(dir).filter((name) => name.endsWith('.tsx')).map((name) => readFileSync(join(dir, name), 'utf8')).join('\n');

// Anchors written in the screen: data-setting-id="x", settingId="x", or a template prefix such as `shortcuts.${action}`.
const literal = [...source.matchAll(/(?:data-setting-id|settingId)="([A-Za-z0-9.-]+)"/g)].map((match) => match[1]);
const prefixes = [...source.matchAll(/data-setting-id=\{`([a-z-]+\.)\$\{[a-zA-Z]+\}`\}/g)].map((match) => match[1]);
const anchors = registry.map((entry) => entry.anchor);

test('registry ids and anchors are unique and anchor equals id', () => {
  assert.equal(new Set(registry.map((entry) => entry.id)).size, registry.length);
  for (const entry of registry) assert.equal(entry.anchor, entry.id);
});

test('every control in the screen has a registry entry', () => {
  const unknown = literal.filter((anchor) => !anchors.includes(anchor));
  assert.deepEqual(unknown, [], 'data-setting-id without a registry entry');
  assert.ok(prefixes.length >= 1, 'dynamic shortcut rows must be anchored');
});

test('every registry entry has a control in the screen', () => {
  const missing = anchors.filter((anchor) => !literal.includes(anchor) && !prefixes.some((prefix) => anchor.startsWith(prefix)));
  assert.deepEqual(missing, [], 'registry entry without a control');
});

test('every entry has a label, a description and at least one keyword, and sections are valid', () => {
  const sections = ['appearance', 'shortcuts', 'api-search', 'contracts', 'environments', 'variables', 'tokens', 'ai', 'documentation', 'scan-rules', 'privacy', 'data', 'about'];
  for (const entry of registry) {
    assert.ok(entry.label.trim() && entry.description.trim() && entry.keywords.length > 0, entry.id);
    assert.ok(sections.includes(entry.section), `${entry.id}: unknown section ${entry.section}`);
    assert.ok(entry.id.startsWith(`${entry.section}.`), `${entry.id}: id must start with its section`);
  }
});

test('labels are unique within a section', () => {
  const seen = new Set<string>();
  for (const entry of registry) {
    const key = `${entry.section}|${entry.label.toLowerCase()}`;
    assert.ok(!seen.has(key), `duplicate label in section: ${entry.label}`);
    seen.add(key);
  }
});

// S20: one canonical control per setting. Labels must be unique; the only allowed repeats are listed here.
const ALIASES: string[][] = [
  // Provider-specific buttons share a purpose but are never shown together: none listed yet.
];

test('labels are unique except for listed aliases (S20)', () => {
  const allowed = new Set(ALIASES.flat());
  const seen = new Map<string, string>();
  const clashes: string[] = [];
  for (const entry of registry) {
    const key = entry.label.trim().toLowerCase().replace(/\s*\(.*\)$/, '');
    const previous = seen.get(key);
    if (previous && !allowed.has(entry.id)) clashes.push(`${previous} / ${entry.id}`);
    seen.set(key, entry.id);
  }
  assert.deepEqual(clashes, [], 'the same setting is exposed in two places; keep one control and link to it');
});

test('no anchor is rendered twice in the screen (S20)', () => {
  const counts = new Map<string, number>();
  for (const anchor of literal) counts.set(anchor, (counts.get(anchor) || 0) + 1);
  assert.deepEqual([...counts].filter(([, n]) => n > 1).map(([a]) => a), []);
});
