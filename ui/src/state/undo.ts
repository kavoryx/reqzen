// Undo and redo for structural changes such as deleting a saved request (step S71). Pure and bounded.
export const MAX_UNDO = 20;

export interface UndoEntry { label: string; undo: () => Promise<void>; redo: () => Promise<void> }
export interface UndoState { undo: UndoEntry[]; redo: UndoEntry[] }

export const emptyUndo: UndoState = { undo: [], redo: [] };

/** A new change: it can be undone, and anything that could have been redone is forgotten. */
export function record(state: UndoState, entry: UndoEntry): UndoState {
  return { undo: [...state.undo, entry].slice(-MAX_UNDO), redo: [] };
}

/** Runs the latest undo. If it fails the stacks are left as they were. */
export async function undoLast(state: UndoState): Promise<{ state: UndoState; label: string; ok: boolean }> {
  const entry = state.undo[state.undo.length - 1];
  if (!entry) return { state, label: '', ok: false };
  try { await entry.undo(); } catch { return { state, label: entry.label, ok: false }; }
  return { state: { undo: state.undo.slice(0, -1), redo: [...state.redo, entry] }, label: entry.label, ok: true };
}

export async function redoLast(state: UndoState): Promise<{ state: UndoState; label: string; ok: boolean }> {
  const entry = state.redo[state.redo.length - 1];
  if (!entry) return { state, label: '', ok: false };
  try { await entry.redo(); } catch { return { state, label: entry.label, ok: false }; }
  return { state: { undo: [...state.undo, entry], redo: state.redo.slice(0, -1) }, label: entry.label, ok: true };
}

/** Typing in a field has its own undo; the structural shortcut must leave those keys alone. */
export function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  if (!el || typeof el.tagName !== 'string') return false;
  return el.isContentEditable === true || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName.toUpperCase());
}
