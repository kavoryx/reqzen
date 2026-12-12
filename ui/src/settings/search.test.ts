import test from 'node:test';
import assert from 'node:assert/strict';
import { registry } from './registry.ts';
import { countsBySection, editDistance, parseSettingHash, searchSettings, settingHash, tokenize } from './search.ts';

const first = (query: string) => searchSettings(query)[0]?.entry.id;

test('query table: the expected setting is first', () => {
  const table: Array<[string, string]> = [
    ['ask before', 'environments.ask-before-sending'],
    ['dark', 'appearance.theme'],
    ['dark mode', 'appearance.theme'],
    ['zoom', 'appearance.text-size'],
    ['font size', 'appearance.text-size'],
    ['remember last', 'privacy.remember-last-execution'],
    ['maximum', 'privacy.max-entries'],
    ['load installed models', 'ai.load-models'],
    ['backup', 'data.backups'],
    ['Theme', 'appearance.theme'],
    ['accent colour', 'appearance.accent'],
    ['request planning', 'ai.request-planning'],
  ];
  for (const [query, expected] of table) assert.equal(first(query), expected, query);
});

test('typo tolerance: one edit on words of five or more letters', () => {
  assert.equal(first('enviroment'), 'environments.add');
  assert.equal(first('shortcus'), searchSettings('shortcuts')[0]?.entry.id);
  assert.equal(first('tehme'), 'appearance.theme', 'a transposition is one edit');
  assert.equal(searchSettings('tehm').length, 0, 'words under five letters are not fuzzy');
  assert.equal(editDistance('theme', 'thmee'), 1);
  assert.equal(editDistance('abc', 'xyz'), 3);
});

test('an exact label beats a prefix, a prefix beats a word match, a word match beats a keyword', () => {
  assert.equal(first('provider'), 'ai.provider');
  const results = searchSettings('token');
  const labelHit = results.findIndex((r) => /token/i.test(r.entry.label));
  const keywordOnly = results.findIndex((r) => !/token/i.test(r.entry.label));
  assert.ok(labelHit >= 0 && (keywordOnly < 0 || labelHit < keywordOnly));
});

test('every word must match; unknown words give no results', () => {
  assert.equal(searchSettings('theme zzzzzz').length, 0);
  assert.equal(searchSettings('').length, 0);
  assert.equal(searchSettings('   ').length, 0);
  assert.equal(searchSettings('proxy').length, 0);
});

test('results are limited, deterministic and carry highlight ranges', () => {
  assert.ok(searchSettings('a', registry, 7).length <= 7);
  assert.deepEqual(searchSettings('token').map((r) => r.entry.id), searchSettings('token').map((r) => r.entry.id));
  const result = searchSettings('ask before')[0];
  const highlighted = result.labelRanges.map(([s, e]) => result.entry.label.slice(s, e).toLowerCase());
  assert.deepEqual(highlighted, ['ask', 'before']);
});

test('every registry entry is findable by its label and by one of its keywords', () => {
  for (const entry of registry) {
    const byLabel = searchSettings(entry.label, registry, registry.length).map((r) => r.entry.id);
    assert.ok(byLabel.includes(entry.id), `label: ${entry.label}`);
    const keyword = entry.keywords[0];
    const byKeyword = searchSettings(keyword, registry, registry.length).map((r) => r.entry.id);
    assert.ok(byKeyword.includes(entry.id), `keyword: ${keyword} (${entry.id})`);
  }
});

test('counts per section and deep links round-trip', () => {
  const counts = countsBySection(searchSettings('token', registry, 100));
  assert.ok((counts.tokens ?? 0) >= 2);
  const entry = registry.find((e) => e.id === 'ai.request-planning')!;
  assert.equal(settingHash(entry), '#settings/ai/request-planning');
  assert.equal(parseSettingHash('#settings/ai/request-planning')?.entry?.id, 'ai.request-planning');
  assert.deepEqual(parseSettingHash('#settings/privacy'), { section: 'privacy' });
  assert.equal(parseSettingHash('#settings/ai/nope'), null);
  assert.equal(parseSettingHash('#settings/unknown'), null);
  assert.equal(parseSettingHash('#other'), null);
  assert.deepEqual(tokenize('Open Settings, now!'), ['open', 'settings', 'now']);
});
