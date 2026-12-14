// The getting-started checklist (step S42). Five tasks, completed by real events in the app (the same events that drive the sample tour),
// kept on this computer, dismissible, and gone once everything is done. Pure reducer so it can be tested.
export type ChecklistTask = 'scan' | 'environment' | 'call' | 'save' | 'ask';
export const CHECKLIST_TASKS: readonly ChecklistTask[] = ['scan', 'environment', 'call', 'save', 'ask'];

export interface ChecklistState { done: ChecklistTask[]; dismissed: boolean }
export type ActivityEvent =
  | { type: 'scan' }
  | { type: 'browse' }
  | { type: 'send'; status: number }
  | { type: 'environment'; environmentId: string }
  | { type: 'ask' }
  | { type: 'save' };

export const emptyChecklist: ChecklistState = { done: [], dismissed: false };

function task(event: ActivityEvent): ChecklistTask | null {
  switch (event.type) {
    case 'scan': return 'scan';
    case 'environment': return event.environmentId ? 'environment' : null;
    case 'send': return Number.isInteger(event.status) && event.status >= 200 && event.status < 300 ? 'call' : null;
    case 'ask': return 'ask';
    case 'save': return 'save';
    default: return null;
  }
}

export function applyChecklistEvent(state: ChecklistState, event: ActivityEvent): ChecklistState {
  const done = task(event);
  if (!done || state.done.includes(done)) return state;
  return { ...state, done: CHECKLIST_TASKS.filter((t) => t === done || state.done.includes(t)) };
}

export const checklistComplete = (state: ChecklistState) => CHECKLIST_TASKS.every((t) => state.done.includes(t));
export const checklistVisible = (state: ChecklistState) => !state.dismissed && !checklistComplete(state);
export const dismissChecklist = (state: ChecklistState): ChecklistState => (state.dismissed ? state : { ...state, dismissed: true });

export function parseChecklist(raw: unknown): ChecklistState {
  if (!raw || typeof raw !== 'object') return emptyChecklist;
  const value = raw as { done?: unknown; dismissed?: unknown };
  const done = Array.isArray(value.done) ? CHECKLIST_TASKS.filter((t) => (value.done as unknown[]).includes(t)) : [];
  return { done, dismissed: value.dismissed === true };
}

const KEY = 'reqzen.checklist.v1';
export function loadChecklist(): ChecklistState {
  try { const text = window.localStorage.getItem(KEY); return text ? parseChecklist(JSON.parse(text)) : emptyChecklist; } catch { return emptyChecklist; }
}
export function saveChecklist(state: ChecklistState): void {
  try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* the checklist still works for this session */ }
}

/** Names used by the opt-in counters in the main process (lib/activation/counters.js). */
export function counterEvent(event: ActivityEvent): 'scan' | 'environment' | 'call' | 'save' | 'ask' | null {
  const t = task(event);
  return t;
}
