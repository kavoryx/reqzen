'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const storage = require('../../lib/storage');
const { createScriptStore, MAX_SOURCE } = require('../../lib/script/store');

const store = () => createScriptStore({ file: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-scripts-')), 'scripts.json'), storage });

test('a saved script starts switched off and keeps its text', () => {
  const s = store();
  const r = s.save('op-1', { pre: 'variables.set("a","1")', post: 'assert(true)' });
  assert.equal(r.ok, true);
  assert.equal(r.script.enabled, false);
  assert.equal(s.get('op-1').pre, 'variables.set("a","1")');
  assert.equal(s.enabledFor('op-1'), null);
});

test('switching on needs the one-time acknowledgement for that workspace', () => {
  const s = store();
  s.save('op-1', { pre: 'x' });
  const refused = s.setEnabled('op-1', true, 'ws-1');
  assert.equal(refused.ok, false);
  assert.equal(refused.needsAcknowledgement, true);
  assert.equal(s.acknowledge('ws-1').ok, true);
  assert.equal(s.setEnabled('op-1', true, 'ws-1').ok, true);
  assert.equal(s.enabledFor('op-1').pre, 'x');
  assert.equal(s.setEnabled('op-1', true, 'ws-2').needsAcknowledgement, true);
  assert.equal(s.setEnabled('op-1', false, 'ws-2').ok, true);
  assert.equal(s.enabledFor('op-1'), null);
});

test('imported scripts always arrive switched off, even over an enabled one', () => {
  const s = store();
  s.acknowledge('ws');
  s.save('op-1', { pre: 'mine' });
  s.setEnabled('op-1', true, 'ws');
  const r = s.importScripts([{ operationId: 'op-1', pre: 'theirs', enabled: true }, { operationId: 'op-2', post: 'other' }, { operationId: '', pre: 'x' }]);
  assert.equal(r.added, 2);
  assert.equal(r.skipped.length, 1);
  assert.equal(s.get('op-1').pre, 'theirs');
  assert.equal(s.get('op-1').imported, true);
  assert.equal(s.enabledFor('op-1'), null);
  assert.equal(s.enabledFor('op-2'), null);
});

test('editing keeps the on/off state, an empty script is removed, and size is limited', () => {
  const s = store();
  s.acknowledge('ws');
  s.save('op-1', { pre: 'a' });
  s.setEnabled('op-1', true, 'ws');
  s.save('op-1', { pre: 'b' });
  assert.equal(s.enabledFor('op-1').pre, 'b');
  assert.equal(s.get('op-1').imported, false);
  s.save('op-1', { pre: '  ', post: '' });
  assert.equal(s.get('op-1').pre, '');
  assert.equal(s.enabledFor('op-1'), null);
  assert.equal(s.save('op-1', { pre: 'x'.repeat(MAX_SOURCE + 1) }).ok, false);
  assert.equal(s.save('', { pre: 'x' }).ok, false);
});

test('a missing or damaged file gives an empty store', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-scripts-')), 'scripts.json');
  fs.writeFileSync(file, 'not json');
  const s = createScriptStore({ file, storage });
  assert.equal(s.get('op').pre, '');
  assert.equal(s.isAcknowledged('ws'), false);
});
