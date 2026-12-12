// The help index (step S73): guides, error explanations and settings in one searchable list. Built in the page from content that ships with the app.
import type { SettingEntry } from '../settings/types.ts';

export type HelpKind = 'guide' | 'error' | 'setting';
export interface HelpEntry {
  id: string; kind: HelpKind; title: string; text: string; keywords: string;
  code?: string; helpId?: string; cause?: string; remediation?: string; settingId?: string; section?: string;
}
export interface Guide { id: string; title: string; body: string }
export interface ErrorInfo { code: string; title: string; cause: string; remediation: string; helpId: string }

export function buildEntries(content: { guides: Guide[]; errors: ErrorInfo[]; settings: SettingEntry[] }): HelpEntry[] {
  return [
    ...content.guides.map((g): HelpEntry => ({ id: `guide:${g.id}`, kind: 'guide', title: g.title, text: g.body, keywords: g.id.replace(/-/g, ' ') })),
    ...content.errors.map((e): HelpEntry => ({ id: `error:${e.code}`, kind: 'error', title: e.title, text: `${e.cause} ${e.remediation}`, keywords: e.code.toLowerCase().replace(/_/g, ' '), code: e.code, helpId: e.helpId, cause: e.cause, remediation: e.remediation })),
    ...content.settings.map((s): HelpEntry => ({ id: `setting:${s.id}`, kind: 'setting', title: s.label, text: s.description, keywords: s.keywords.join(' '), settingId: s.id, section: s.section })),
  ];
}

const STOP = new Set(['the', 'and', 'for', 'was', 'not', 'could', 'this', 'that', 'with', 'from', 'are', 'has', 'have', 'been', 'but', 'you', 'your', 'can', 'did', 'does']);
const words = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 0);

/** Entries that match every word of the query (a word may be the start of a longer one), best first. */
export function searchHelp(entries: HelpEntry[], query: string, limit = 12, loose = false): HelpEntry[] {
  const terms = loose ? words(query).filter((w) => w.length > 2 && !STOP.has(w)) : words(query);
  if (terms.length === 0) return [];
  const scored: Array<{ entry: HelpEntry; score: number; order: number }> = [];
  entries.forEach((entry, order) => {
    const title = words(entry.title); const keys = words(entry.keywords); const body = words(entry.text);
    let score = 0;
    for (const term of terms) {
      const has = (list: string[]) => list.some((w) => w === term || w.startsWith(term));
      const exact = (list: string[]) => list.includes(term);
      if (has(title)) score += exact(title) ? 8 : 5;
      else if (has(keys)) score += exact(keys) ? 4 : 3;
      else if (has(body)) score += 1;
      else if (!loose) return;
    }
    if (loose && score === 0) return;
    if (entry.code && query.trim().toUpperCase() === entry.code) score += 50;
    scored.push({ entry, score, order });
  });
  return scored.sort((a, b) => b.score - a.score || a.order - b.order).slice(0, limit).map((s) => s.entry);
}

export function entryForCode(entries: HelpEntry[], code: string): HelpEntry | undefined {
  return entries.find((e) => e.code === code);
}
