import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_UNDO, emptyUndo, isEditableTarget, record, redoLast, undoLast, type UndoEntry } from './undo.ts';

const entry = (label: string, log: string[], failUndo = false): UndoEntry => ({
  label, undo: async () => { if (failUndo) throw new Error('no'); log.push(`undo ${label}`); }, redo: async () => { log.push(`redo ${label}`); },
});

test('undo and redo run in order and move entries between the stacks', async () => {
  const log: string[] = [];
  let s = record(record(emptyUndo, entry('a', log)), entry('b', log));
  const u1 = await undoLast(s); s = u1.state;
  assert.deepEqual([u1.label, u1.ok], ['b', true]);
  s = (await undoLast(s)).state;
  s = (await redoLast(s)).state;
  assert.deepEqual(log, ['undo b', 'undo a', 'redo a']);
  assert.deepEqual([s.undo.length, s.redo.length], [1, 1]);
});

test('a new change forgets the redo stack, and the stack is bounded', async () => {
  const log: string[] = [];
  let s = record(emptyUndo, entry('a', log));
  s = (await undoLast(s)).state;
  assert.equal(s.redo.length, 1);
  s = record(s, entry('b', log));
  assert.equal(s.redo.length, 0);
  for (let i = 0; i < MAX_UNDO + 5; i += 1) s = record(s, entry(`n${i}`, log));
  assert.equal(s.undo.length, MAX_UNDO);
});

test('a failed undo changes nothing, and empty stacks do nothing', async () => {
  const log: string[] = [];
  const s = record(emptyUndo, entry('a', log, true));
  const r = await undoLast(s);
  assert.equal(r.ok, false);
  assert.equal(r.state, s);
  assert.equal((await undoLast(emptyUndo)).ok, false);
  assert.equal((await redoLast(emptyUndo)).ok, false);
});

test('editable fields keep their own undo', () => {
  assert.equal(isEditableTarget({ tagName: 'INPUT' } as unknown as EventTarget), true);
  assert.equal(isEditableTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget), true);
  assert.equal(isEditableTarget({ tagName: 'BUTTON' } as unknown as EventTarget), false);
  assert.equal(isEditableTarget(null), false);
});
