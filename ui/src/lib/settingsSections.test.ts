import test from 'node:test';
import assert from 'node:assert/strict';
import { asSettingsSection, SETTINGS_SECTIONS } from './settingsSections.ts';
import { defaultSettingsOrder } from '../constants/preferences.ts';

test('known sections pass through; anything else becomes Appearance', () => {
  for (const id of SETTINGS_SECTIONS) assert.equal(asSettingsSection(id), id);
  for (const bad of ['', 'nope', '../x', null, undefined, 5, {}]) assert.equal(asSettingsSection(bad), 'appearance');
});

test('every reorderable section is known, and the extra ones are the fixed pages', () => {
  for (const id of defaultSettingsOrder) assert.ok(SETTINGS_SECTIONS.includes(id), id);
  assert.deepEqual(SETTINGS_SECTIONS.filter((id) => !defaultSettingsOrder.includes(id)).sort(), ['about', 'data', 'rule-packs']);
});
