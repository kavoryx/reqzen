import test from 'node:test';
import assert from 'node:assert/strict';
import { folderLine, initialEditor, inUseRows, isInUse, kindOfPreset, presetText, readView, scanRulesNote, suggestionPrompt, suggestionsFrom } from './scanRulesModel.ts';
import { confirmProblem } from '../../components/ConfirmDialog/model.ts';

const spring = { id: 'spring', rules: { name: 'Spring MVC (Java)' } };
const nest = { id: 'nestjs', rules: { name: 'NestJS (TypeScript)' } };
const dgs = { id: 'graphql-dgs', rules: { kind: 'graphql', name: 'Spring Boot GraphQL (Netflix DGS)' } };
const sg = { id: 'graphql-spring', rules: { kind: 'graphql', name: 'Spring for GraphQL' } };

const reply = (over: Record<string, unknown> = {}) => ({
  rules: spring.rules, presets: [spring, nest], graphqlRules: dgs.rules, graphqlPresets: [dgs, sg],
  selection: { last: 'http', http: { presetId: 'spring', name: 'Spring MVC (Java)', modified: false, explicit: false }, graphql: { presetId: 'graphql-dgs', name: dgs.rules.name, modified: false, explicit: false } },
  ...over,
});

test('a reply that is not a rules view is refused', () => {
  assert.equal(readView(null), null);
  assert.equal(readView({ ok: true }), null);
  assert.ok(readView(reply()));
});

test('Settings opens on the rules the user saved last, and on the preset they picked (the reported reset bug)', () => {
  const picked = reply({
    graphqlRules: sg.rules,
    selection: { last: 'graphql', http: { presetId: 'spring', name: '', modified: false, explicit: false }, graphql: { presetId: 'graphql-spring', name: sg.rules.name, modified: false, explicit: true } },
  });
  const editor = initialEditor(readView(picked)!);
  assert.equal(editor.kind, 'graphql');
  assert.equal(editor.presetId, 'graphql-spring', 'not the first preset');
  assert.match(editor.text, /Spring for GraphQL/);
});

test('custom or unknown saved rules fall back to the default preset of their kind, but keep their own text', () => {
  const custom = reply({ rules: { name: 'Mine' }, selection: { last: 'http', http: { presetId: 'custom', name: 'Mine', modified: false, explicit: true }, graphql: { presetId: 'graphql-dgs', name: '', modified: false, explicit: false } } });
  const editor = initialEditor(readView(custom)!);
  assert.equal(editor.presetId, 'spring');
  assert.match(editor.text, /Mine/);
});

test('presets are looked up by id, and the kind comes from the lists first', () => {
  const view = readView(reply({ presets: [spring, { id: 'pack:x:0', rules: { name: 'X' } }], graphqlPresets: [dgs, { id: 'pack:y:0', rules: { kind: 'graphql', name: 'Y' } }] }))!;
  assert.equal(kindOfPreset(view, 'pack:x:0'), 'http');
  assert.equal(kindOfPreset(view, 'pack:y:0'), 'graphql');
  assert.equal(kindOfPreset(view, 'graphql-unknown'), 'graphql');
  assert.equal(kindOfPreset(null, 'spring'), 'http');
  assert.match(presetText(view, 'graphql-dgs') || '', /Netflix DGS/);
  assert.equal(presetText(view, 'nope'), null);
});

test('"In use" marks the saved GraphQL preset only when the user saved it; REST always has an active preset', () => {
  const view = readView(reply())!;
  assert.equal(isInUse(view, 'spring'), true);
  assert.equal(isInUse(view, 'graphql-dgs'), false, 'the automatic default is not a choice');
  const saved = readView(reply({ selection: { last: 'graphql', http: { presetId: 'spring', name: '', modified: false, explicit: false }, graphql: { presetId: 'graphql-spring', name: '', modified: false, explicit: true } } }))!;
  assert.equal(isInUse(saved, 'graphql-spring'), true);
  assert.equal(isInUse(saved, 'graphql-dgs'), false);
});

test('the rules-in-use panel says what the next scan will use, in words', () => {
  const auto = inUseRows(readView(reply())!);
  assert.deepEqual(auto.map((r) => r.label), ['REST rules', 'GraphQL rules']);
  assert.match(auto[1].status, /Automatic/);
  const edited = inUseRows(readView(reply({ selection: { last: 'http', http: { presetId: 'spring', name: '', modified: true, explicit: true }, graphql: { presetId: 'custom', name: '', modified: false, explicit: true } } }))!);
  assert.match(edited[0].status, /edited/);
  assert.match(edited[1].status, /custom/);
  assert.deepEqual(inUseRows(null), []);
});

test('a scan says which rules it used', () => {
  assert.equal(scanRulesNote({ rulesUsed: { http: 'Spring MVC (Java)', graphql: 'Spring for GraphQL' } }), 'Rules used: REST: Spring MVC (Java) · GraphQL: Spring for GraphQL.');
  assert.equal(scanRulesNote({}), '');
  assert.equal(scanRulesNote(null), '');
});

test('suggestions are merged per preset and the prompts are complete confirmations', () => {
  const report = { ruleSuggestions: [
    { service: 'a', presetId: 'graphql-spring', name: 'GraphQL · Spring for GraphQL', reason: 'Found X.', current: 'DGS', applied: false },
    { service: 'b', presetId: 'graphql-spring', name: 'GraphQL · Spring for GraphQL', reason: 'Found X.', current: 'DGS', applied: false },
    { service: 'c', presetId: 'graphql-nestjs', name: 'NestJS', reason: 'Found Y.', current: 'DGS', applied: true },
    { nope: true },
  ] };
  const list = suggestionsFrom(report);
  assert.equal(list.length, 2);
  assert.equal(list[0].service, 'a, b');
  for (const s of list) assert.equal(confirmProblem({ ...suggestionPrompt(s), tone: 'caution' }), '');
  assert.match(suggestionPrompt(list[0]).confirmLabel, /scan again/);
  assert.match(suggestionPrompt(list[1]).confirmLabel, /Save/);
  assert.deepEqual(suggestionsFrom(undefined), []);
});

test('the detect-from-folder result reads as plain sentences', () => {
  assert.match(folderLine({ name: 'shop', path: '', operations: 3, graphql: null }), /no GraphQL found \(3 REST operations\)/);
  const g = { stack: 'dgs', presetId: 'graphql-dgs', name: 'GraphQL · Netflix DGS', confidence: 'high', reason: '', operations: 1, matchesCurrent: true };
  assert.match(folderLine({ name: 'shop', path: '', operations: 1, graphql: g }), /1 GraphQL operation, high confidence\)\. Already your chosen rules/);
});
