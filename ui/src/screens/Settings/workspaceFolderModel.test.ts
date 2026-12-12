import test from 'node:test';
import assert from 'node:assert/strict';
import { countsLine, exportLine, importLine, rescanLine } from './workspaceFolderModel.ts';

test('counts use the right singular and plural', () => {
  assert.equal(countsLine({ environments: 1, variables: 2, requests: 0, flows: 1, overrides: 1 }), '1 environment, 2 variables, 0 requests, 1 flow, 1 edit to a scanned API');
});

test('the export line says what was left out and never a value', () => {
  assert.equal(exportLine({ written: 0, unchanged: 5, removed: 0, omitted: [] }), 'Nothing changed in the folder.');
  assert.match(exportLine({ written: 2, unchanged: 3, removed: 1, omitted: ['variable apiToken'] }), /2 files written, 3 unchanged, 1 old file removed\. Left out because they looked like secrets: variable apiToken\./);
});

test('the import line lists adds, updates, repeats and API edits', () => {
  assert.equal(importLine({ added: 2, updated: 0, skipped: 1, overrides: { applied: 1, notInCatalog: 2 } }), '2 added, 0 updated, 1 already there, 1 API edit applied, 2 API edits waiting for a catalog that has them.');
});

test('the rescan line is plain with and without a report', () => {
  assert.equal(rescanLine(null), 'No rescan since Reqzen started.');
  assert.equal(rescanLine({}), 'The last rescan changed nothing that has your edits.');
  assert.match(rescanLine({ added: 1, orphaned: 2, conflicts: 1 }), /1 new API; 2 APIs no longer found but kept; 1 edit kept over a change in the code\./);
});
