// Pure logic for the Scan rules screen: which preset is in use, what the editor should show, and the wording for the
// "rules in use" panel and for rule suggestions. No React and no calls to the main process.
export type RuleKind = 'http' | 'graphql';
export type RulePreset = { id: string; rules: Record<string, unknown> };
export type RuleChoice = { presetId: string; name: string; modified: boolean; explicit: boolean };
export type ScanRulesView = {
  rules: Record<string, unknown>;
  presets: RulePreset[];
  graphqlRules: Record<string, unknown>;
  graphqlPresets: RulePreset[];
  selection: { last: RuleKind; http: RuleChoice; graphql: RuleChoice };
};
export type RuleSuggestion = { service?: string; presetId: string; name: string; reason: string; current: string; applied: boolean };
export type FolderSuggestion = {
  name: string;
  path: string;
  operations: number;
  graphql: null | { stack: string; presetId: string; name: string; confidence: string; reason: string; operations: number; matchesCurrent: boolean };
};

const isRecord = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);

const EMPTY_CHOICE: RuleChoice = { presetId: '', name: '', modified: false, explicit: false };

/** Reads the reply of scanRules:get / scanRules:save. Returns null when it does not look like a rules view. */
export function readView(value: unknown): ScanRulesView | null {
  if (!isRecord(value) || !isRecord(value.rules) || !isRecord(value.selection)) return null;
  const choice = (raw: unknown, fallback: string): RuleChoice => {
    const r = isRecord(raw) ? raw : {};
    return { presetId: text(r.presetId, fallback), name: text(r.name), modified: r.modified === true, explicit: r.explicit === true };
  };
  const list = (raw: unknown): RulePreset[] => (Array.isArray(raw) ? raw.filter((p): p is RulePreset => isRecord(p) && typeof p.id === 'string' && isRecord(p.rules)) : []);
  const sel = value.selection;
  return {
    rules: value.rules,
    presets: list(value.presets),
    graphqlRules: isRecord(value.graphqlRules) ? value.graphqlRules : {},
    graphqlPresets: list(value.graphqlPresets),
    selection: { last: sel.last === 'graphql' ? 'graphql' : 'http', http: choice(sel.http, 'spring'), graphql: choice(sel.graphql, 'graphql-dgs') },
  };
}

/** Which kind of rules a preset id belongs to. Built-in GraphQL presets start with "graphql-"; packs are looked up in the lists. */
export function kindOfPreset(view: ScanRulesView | null, presetId: string): RuleKind {
  if (view?.graphqlPresets.some((p) => p.id === presetId)) return 'graphql';
  if (view?.presets.some((p) => p.id === presetId)) return 'http';
  return presetId.startsWith('graphql-') ? 'graphql' : 'http';
}

/** What the editor shows when Settings opens: the rules of the kind the user saved last, and their preset. */
export function initialEditor(view: ScanRulesView): { kind: RuleKind; presetId: string; text: string } {
  const kind = view.selection.last;
  const rules = kind === 'graphql' ? view.graphqlRules : view.rules;
  const choice = view.selection[kind];
  const lists = kind === 'graphql' ? view.graphqlPresets : view.presets;
  // A "custom" set has no preset of its own: the dropdown falls back to the default preset of that kind.
  const presetId = lists.some((p) => p.id === choice.presetId) ? choice.presetId : (kind === 'graphql' ? 'graphql-dgs' : 'spring');
  return { kind, presetId, text: JSON.stringify(rules, null, 2) };
}

/** The editor text for a preset, or null when the preset is not known. */
export function presetText(view: ScanRulesView | null, presetId: string): string | null {
  const found = view ? [...view.presets, ...view.graphqlPresets].find((p) => p.id === presetId) : undefined;
  return found ? JSON.stringify(found.rules, null, 2) : null;
}

/** The rule set a preset id was last saved as (so "Load preset" can say it is already in use). */
export function isInUse(view: ScanRulesView | null, presetId: string): boolean {
  if (!view) return false;
  const kind = kindOfPreset(view, presetId);
  const choice = view.selection[kind];
  return choice.presetId === presetId && (kind === 'graphql' ? choice.explicit : true);
}

/** One line per kind for the "Rules in use" panel. Colour is never the only signal. */
export function inUseRows(view: ScanRulesView | null): { kind: RuleKind; label: string; name: string; status: string }[] {
  if (!view) return [];
  const row = (kind: RuleKind, label: string): { kind: RuleKind; label: string; name: string; status: string } => {
    const c = view.selection[kind];
    const name = text((kind === 'graphql' ? view.graphqlRules : view.rules).name, c.name || 'Unnamed rules');
    let status: string;
    if (kind === 'graphql' && !c.explicit) status = 'Automatic: each project gets the GraphQL rules that fit what it uses';
    else if (c.modified) status = 'Saved, edited from the preset';
    else if (c.presetId === 'custom') status = 'Saved, custom rules';
    else status = kind === 'http' && !c.explicit ? 'Default' : 'Saved';
    return { kind, label, name, status };
  };
  return [row('http', 'REST rules'), row('graphql', 'GraphQL rules')];
}

/** The sentence shown after a scan: which rules it used, and a rule change that was applied on its own. */
export function scanRulesNote(report: unknown): string {
  const r = isRecord(report) ? report : {};
  const used = isRecord(r.rulesUsed) ? r.rulesUsed : {};
  const graphql = text(used.graphql);
  const http = text(used.http);
  if (!graphql && !http) return '';
  const parts = [http && `REST: ${http}`, graphql && `GraphQL: ${graphql}`].filter(Boolean);
  return `Rules used: ${parts.join(' · ')}.`;
}

/** Suggestions from a scan report that the user has not accepted yet, one per preset. */
export function suggestionsFrom(report: unknown): RuleSuggestion[] {
  const r = isRecord(report) ? report : {};
  const raw = Array.isArray(r.ruleSuggestions) ? r.ruleSuggestions : [];
  const seen = new Map<string, RuleSuggestion>();
  for (const item of raw) {
    if (!isRecord(item) || typeof item.presetId !== 'string') continue;
    const prior = seen.get(item.presetId);
    const service = text(item.service);
    if (prior) { if (service && !prior.service?.split(', ').includes(service)) prior.service = `${prior.service}, ${service}`; continue; }
    seen.set(item.presetId, { service, presetId: item.presetId, name: text(item.name), reason: text(item.reason), current: text(item.current), applied: item.applied === true });
  }
  return [...seen.values()];
}

/** The confirmation that asks whether to load the suggested rules (shown with confirmAction). */
export function suggestionPrompt(s: RuleSuggestion): { title: string; what: string; where: string; consequence: string; confirmLabel: string; cancelLabel: string } {
  const where = s.service ? ` in ${s.service}` : '';
  return s.applied
    ? { title: 'Save the detected GraphQL rules?', what: `${s.name}${where}`, where: 'This computer: Settings, Scan rules', consequence: `${s.reason} This scan used these rules because you have not chosen GraphQL rules. Saving them makes every later scan use them. You can change them in Settings.`, confirmLabel: 'Save as my GraphQL rules', cancelLabel: 'Not now' }
    : { title: 'Use different GraphQL rules?', what: `${s.name}${where}`, where: 'This computer: Settings, Scan rules', consequence: `${s.reason} Your saved rules are "${s.current}". Loading the suggested rules replaces them and scans again.`, confirmLabel: 'Load rules and scan again', cancelLabel: 'Keep my rules' };
}

/** Wording for one project in the "Detect from a folder" result. */
export function folderLine(p: FolderSuggestion): string {
  if (!p.graphql) return `${p.name}: no GraphQL found (${p.operations} REST operation${p.operations === 1 ? '' : 's'}).`;
  const g = p.graphql;
  const count = `${g.operations} GraphQL operation${g.operations === 1 ? '' : 's'}`;
  return `${p.name}: ${g.name} (${count}, ${g.confidence} confidence).${g.matchesCurrent ? ' Already your chosen rules.' : ''}`;
}

export { EMPTY_CHOICE };
