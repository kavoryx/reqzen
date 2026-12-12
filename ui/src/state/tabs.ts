// The open tabs (step S70). Pure functions only: the app keeps one TabsState, and every change returns a new one.
export const MAX_TABS = 12;

export interface TabDraft {
  environmentId: string;
  values: Record<string, string>;
  document: string;
  headers: string;
  body: unknown;
  useAccessToken: boolean;
  acceptIncomplete: boolean;
}

export interface Tab {
  id: string;
  workspaceId: string;
  operationId: string;
  title: string;
  /** True when the draft holds edits the user has not sent or saved yet. */
  dirty: boolean;
  draft: TabDraft | null;
}

export interface TabsState { tabs: Tab[]; activeId: string }

export const emptyTabs: TabsState = { tabs: [], activeId: '' };

export const tabKey = (workspaceId: string, operationId: string) => JSON.stringify([workspaceId, operationId]);

export interface OpenInput { workspaceId: string; operationId: string; title: string }
export interface OpenResult { state: TabsState; tab: Tab | null; refused: boolean }

/** Opens a request in a tab: an existing tab for the same request is just brought forward. At the limit, the oldest tab with no edits is replaced; if every tab has edits the open is refused. */
export function openTab(state: TabsState, input: OpenInput, newId: string): OpenResult {
  const key = tabKey(input.workspaceId, input.operationId);
  const existing = state.tabs.find((t) => tabKey(t.workspaceId, t.operationId) === key);
  if (existing) return { state: { ...state, activeId: existing.id }, tab: existing, refused: false };
  let tabs = state.tabs;
  if (tabs.length >= MAX_TABS) {
    const victim = tabs.find((t) => !t.dirty && t.id !== state.activeId) || tabs.find((t) => !t.dirty);
    if (!victim) return { state, tab: null, refused: true };
    tabs = tabs.filter((t) => t.id !== victim.id);
  }
  const tab: Tab = { id: newId, workspaceId: input.workspaceId, operationId: input.operationId, title: input.title, dirty: false, draft: null };
  return { state: { tabs: [...tabs, tab], activeId: tab.id }, tab, refused: false };
}

export function activate(state: TabsState, id: string): TabsState {
  return state.tabs.some((t) => t.id === id) ? { ...state, activeId: id } : state;
}

/** Closes a tab; the next one (or the previous, when it was last) becomes active. */
export function closeTab(state: TabsState, id: string): TabsState {
  const at = state.tabs.findIndex((t) => t.id === id);
  if (at < 0) return state;
  const tabs = state.tabs.filter((t) => t.id !== id);
  const activeId = state.activeId !== id ? state.activeId : (tabs[at] || tabs[at - 1] || { id: '' }).id;
  return { tabs, activeId };
}

export function setDraft(state: TabsState, id: string, draft: TabDraft, dirty: boolean): TabsState {
  let changed = false;
  const tabs = state.tabs.map((t) => { if (t.id !== id) return t; changed = true; return { ...t, draft, dirty }; });
  return changed ? { ...state, tabs } : state;
}

/** After a send or a save the edits are no longer "unsaved": the draft is kept so the tab reopens as it was. */
export function markClean(state: TabsState, id: string): TabsState {
  return { ...state, tabs: state.tabs.map((t) => (t.id === id && t.dirty ? { ...t, dirty: false } : t)) };
}

export function retitle(state: TabsState, id: string, title: string): TabsState {
  return { ...state, tabs: state.tabs.map((t) => (t.id === id && t.title !== title ? { ...t, title } : t)) };
}

export function moveTab(state: TabsState, id: string, toIndex: number): TabsState {
  const from = state.tabs.findIndex((t) => t.id === id);
  if (from < 0) return state;
  const to = Math.max(0, Math.min(state.tabs.length - 1, toIndex));
  if (from === to) return state;
  const tabs = [...state.tabs];
  const [moved] = tabs.splice(from, 1);
  tabs.splice(to, 0, moved);
  return { ...state, tabs };
}

export function closeOthers(state: TabsState, id: string): TabsState {
  const keep = state.tabs.find((t) => t.id === id);
  return keep ? { tabs: [keep], activeId: keep.id } : state;
}

/** A readable, short title for a tab (the request's own name, trimmed). */
export function tabTitle(summary: string | undefined, method: string, path: string): string {
  const name = (summary || '').trim() || `${method} ${path}`.trim();
  return name.length > 40 ? `${name.slice(0, 39)}…` : name;
}

export function draftsEqual(a: TabDraft | null, b: TabDraft | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown) => (typeof v === 'string' ? v : '');

/** The session the main process returns: trusted only as far as it is checked here. */
export function fromSession(raw: unknown): TabsState {
  const data = isObject(raw) ? raw : {};
  const tabs: Tab[] = [];
  for (const entry of Array.isArray(data.tabs) ? data.tabs : []) {
    if (!isObject(entry) || tabs.length >= MAX_TABS) continue;
    const id = str(entry.id);
    const operationId = str(entry.operationId);
    if (!id || !operationId || tabs.some((t) => t.id === id)) continue;
    const d = isObject(entry.draft) ? entry.draft : null;
    const draft: TabDraft | null = d ? {
      environmentId: str(d.environmentId), values: isObject(d.values) ? Object.fromEntries(Object.entries(d.values).filter(([, v]) => typeof v === 'string')) as Record<string, string> : {},
      document: str(d.document), headers: str(d.headers), body: d.body ?? null, useAccessToken: d.useAccessToken === true, acceptIncomplete: d.acceptIncomplete === true,
    } : null;
    tabs.push({ id, workspaceId: str(entry.workspaceId), operationId, title: str(entry.title), dirty: entry.dirty === true && draft !== null, draft });
  }
  const wanted = str(data.activeId);
  return { tabs, activeId: tabs.some((t) => t.id === wanted) ? wanted : (tabs[0] ? tabs[0].id : '') };
}

export function toSession(state: TabsState): { activeId: string; tabs: Tab[] } {
  return { activeId: state.activeId, tabs: state.tabs };
}

export function dirtyCount(state: TabsState): number {
  return state.tabs.filter((t) => t.dirty).length;
}
