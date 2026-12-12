import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RulePacks } from './RulePacks.tsx';
import { canInstall, installNote, presetId, provenanceLabel, testSummary } from './rulePacksModel.ts';
import type { Inspection } from './rulePacksModel.ts';

const info = (over: Partial<Inspection> = {}): Inspection => ({ ok: true, problems: [], warnings: [], manifest: { id: 'micronaut-java', name: 'Micronaut (Java)', version: '1.0.0', author: 'A', frameworks: ['Micronaut'], description: '' }, hash: 'a'.repeat(64), provenance: { status: 'unsigned', fingerprint: '' }, ruleSets: [{ index: 0, name: 'R', kind: 'http' }], tests: 2, installed: null, needsAccept: true, ...over });

test('provenance is always a word, and says what it does and does not prove', () => {
  assert.equal(provenanceLabel({ status: 'verified', fingerprint: 'x' }).label, 'Verified');
  assert.equal(provenanceLabel({ status: 'signed-untrusted', fingerprint: 'x' }).label, 'Signed, key not trusted');
  assert.equal(provenanceLabel({ status: 'unsigned', fingerprint: '' }).label, 'Unsigned');
  assert.match(provenanceLabel({ status: 'tampered', fingerprint: '' }).detail, /not used/);
});

test('Install needs a passing pack, and an unverified one also needs the trust box', () => {
  assert.equal(canInstall(null, true), false);
  assert.equal(canInstall(info(), false), false);
  assert.equal(canInstall(info(), true), true);
  assert.equal(canInstall(info({ needsAccept: false }), false), true);
  assert.equal(canInstall(info({ ok: false, problems: ['x'] }), true), false);
});

test('the review says whether this is new, an upgrade, or a repeat', () => {
  assert.equal(installNote(info()), 'New: Micronaut (Java) 1.0.0');
  assert.equal(installNote(info({ installed: { version: '0.9.0' } })), 'Replaces version 0.9.0 with 1.0.0.');
  assert.match(installNote(info({ installed: { version: '1.0.0' } })), /Already installed/);
  assert.equal(installNote({ ok: false, problems: [], warnings: [] }), '');
});

test('test summaries and preset ids read plainly', () => {
  assert.equal(testSummary(2, 0), 'All 2 tests passed.');
  assert.equal(testSummary(1, 0), 'All 1 test passed.');
  assert.equal(testSummary(1, 1), '1 of 2 tests failed.');
  assert.equal(presetId('micronaut-java', 0), 'pack:micronaut-java:0');
});

test('the screen renders its three parts, and an empty list says so', () => {
  const html = renderToStaticMarkup(h(RulePacks, { onNotify: () => undefined, onUse: () => undefined }));
  assert.match(html, /Rule packs/);
  assert.match(html, /data only: it never runs code/);
  assert.match(html, /No packs installed yet/);
  assert.match(html, /Add a pack/);
  assert.match(html, /Registry \(optional\)/);
  assert.match(html, /only when you press Open registry/);
});
