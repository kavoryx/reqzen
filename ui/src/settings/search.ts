// Offline search over the settings registry (step S18). No model, no network; scoring is deterministic.
import { registry } from './registry.ts';
import type { SettingEntry } from './types.ts';
import type { SettingsSection } from '../types/ui.ts';

export interface SettingResult {
  entry: SettingEntry;
  score: number;
  /** [start, end) ranges inside entry.label that matched, for highlighting. */
  labelRanges: Array<[number, number]>;
}

const WORD = /[a-z0-9]+/g;

export function tokenize(text: string): string[] {
  return text.toLowerCase().match(WORD) ?? [];
}

/** Damerau–Levenshtein (optimal string alignment) distance. Small inputs only. */
export function editDistance(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

const TYPO_MIN_LENGTH = 5;
const isTypo = (token: string, word: string) => token.length >= TYPO_MIN_LENGTH && word.length >= TYPO_MIN_LENGTH && editDistance(token, word) <= 1;

function labelRanges(label: string, tokens: string[]): Array<[number, number]> {
  const lower = label.toLowerCase();
  const ranges: Array<[number, number]> = [];
  for (const match of lower.matchAll(WORD)) {
    const word = match[0];
    const start = match.index ?? 0;
    for (const token of tokens) {
      if (word.startsWith(token)) { ranges.push([start, start + token.length]); break; }
      if (isTypo(token, word)) { ranges.push([start, start + word.length]); break; }
    }
  }
  return ranges;
}

/**
 * Score for one token against one entry, or 0 when the token matches nothing.
 * label word 3 (prefix or exact), label word with one typo 2.5, keyword 2, description word 1.
 */
function tokenScore(token: string, labelWords: string[], keywordWords: string[], descriptionWords: string[]): number {
  if (labelWords.some((word) => word.startsWith(token))) return 3;
  if (labelWords.some((word) => isTypo(token, word))) return 2.5;
  if (keywordWords.some((word) => word.startsWith(token))) return 2;
  if (keywordWords.some((word) => isTypo(token, word))) return 1.5;
  if (descriptionWords.some((word) => word.startsWith(token))) return 1;
  return 0;
}

/** Ranked results for a query. Every query word must match; ties keep registry order. */
export function searchSettings(query: string, entries: SettingEntry[] = registry, limit = 20): SettingResult[] {
  const tokens = tokenize(query);
  if (tokens.length === 0) return [];
  const normalised = tokens.join(' ');
  const results: Array<SettingResult & { order: number }> = [];
  entries.forEach((entry, order) => {
    const labelWords = tokenize(entry.label);
    const keywordWords = entry.keywords.flatMap(tokenize);
    const descriptionWords = tokenize(entry.description);
    let score = 0;
    for (const token of tokens) {
      const value = tokenScore(token, labelWords, keywordWords, descriptionWords);
      if (value === 0) return;
      score += value;
    }
    const labelText = labelWords.join(' ');
    if (labelText === normalised) score += 100;       // exact label
    else if (labelText.startsWith(normalised)) score += 4 * tokens.length; // label prefix
    results.push({ entry, score, labelRanges: labelRanges(entry.label, tokens), order });
  });
  results.sort((a, b) => b.score - a.score || a.order - b.order);
  return results.slice(0, limit).map(({ order: _order, ...rest }) => rest);
}

/** How many results fall in each section (for the rail). */
export function countsBySection(results: SettingResult[]): Partial<Record<SettingsSection, number>> {
  const counts: Partial<Record<SettingsSection, number>> = {};
  for (const result of results) counts[result.entry.section] = (counts[result.entry.section] ?? 0) + 1;
  return counts;
}

/** `#settings/<section>/<slug>` for an entry (the slug is the id without its section prefix). */
export function settingHash(entry: SettingEntry): string {
  return `#settings/${entry.section}/${entry.id.slice(entry.section.length + 1)}`;
}

/** Reads a deep link. Returns null unless it names a registered setting; `#settings/<section>` alone opens just the section. */
export function parseSettingHash(hash: string, entries: SettingEntry[] = registry): { section: SettingsSection; entry?: SettingEntry } | null {
  const match = /^#settings\/([a-z-]+)(?:\/([A-Za-z0-9.-]+))?$/.exec(hash);
  if (!match) return null;
  const section = match[1] as SettingsSection;
  if (!entries.some((entry) => entry.section === section)) return null;
  if (!match[2]) return { section };
  const entry = entries.find((item) => item.id === `${section}.${match[2]}`);
  return entry ? { section, entry } : null;
}
