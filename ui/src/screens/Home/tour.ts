// The sample tour (step S41). Five steps; each one is completed by a real event in the app, never by pressing "Next".
// The reducer is pure so it can be tested; the small storage helpers keep progress between runs (a per-viewer convenience only).
export type TourStep = 'browse' | 'send' | 'environment' | 'ask' | 'save';
export const TOUR_STEPS: readonly TourStep[] = ['browse', 'send', 'environment', 'ask', 'save'];
export const STAGING_ENVIRONMENT_ID = 'sample-staging';

export interface TourState { done: TourStep[]; dismissed: boolean }
export type TourEvent =
  | { type: 'browse' }
  | { type: 'send'; status: number }
  | { type: 'environment'; environmentId: string }
  | { type: 'ask' }
  | { type: 'save' };

export const emptyTour: TourState = { done: [], dismissed: false };

function completes(event: TourEvent): TourStep | null {
  switch (event.type) {
    case 'browse': return 'browse';
    case 'send': return Number.isInteger(event.status) && event.status >= 200 && event.status < 300 ? 'send' : null;
    case 'environment': return event.environmentId === STAGING_ENVIRONMENT_ID ? 'environment' : null;
    case 'ask': return 'ask';
    case 'save': return 'save';
    default: return null;
  }
}

/** Applies one event. Steps can be completed in any order; a completed step stays completed; events that do not count change nothing. */
export function applyTourEvent(state: TourState, event: TourEvent): TourState {
  const step = completes(event);
  if (!step || state.done.includes(step)) return state;
  return { ...state, done: TOUR_STEPS.filter((s) => s === step || state.done.includes(s)) };
}

export const nextStep = (state: TourState): TourStep | null => TOUR_STEPS.find((s) => !state.done.includes(s)) || null;
export const isComplete = (state: TourState) => nextStep(state) === null;

export const dismissTour = (state: TourState): TourState => (state.dismissed ? state : { ...state, dismissed: true });

const KEY = 'reqzen.sampleTour.v1';

export function parseTour(raw: unknown): TourState {
  if (!raw || typeof raw !== 'object') return emptyTour;
  const value = raw as { done?: unknown; dismissed?: unknown };
  const done = Array.isArray(value.done) ? TOUR_STEPS.filter((s) => (value.done as unknown[]).includes(s)) : [];
  return { done, dismissed: value.dismissed === true };
}

export function loadTour(): TourState {
  try { const text = window.localStorage.getItem(KEY); return text ? parseTour(JSON.parse(text)) : emptyTour; } catch { return emptyTour; }
}
export function saveTour(state: TourState): void {
  try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* the tour still works for this session */ }
}
export function clearTour(): void {
  try { window.localStorage.removeItem(KEY); } catch { /* nothing to clear */ }
}
