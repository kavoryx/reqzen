// Compares two saved runs of the same request (step S71): JSON bodies by path, anything else by line. Pure.
export interface DiffLine { kind: 'added' | 'removed' | 'changed'; path: string; before?: string; after?: string }
export interface DiffResult { mode: 'same' | 'json' | 'text'; lines: DiffLine[]; truncated: boolean }

export const MAX_DIFF_LINES = 500;
const MAX_LCS_CELLS = 4_000_000;
const clip = (v: string) => (v.length > 160 ? `${v.slice(0, 159)}…` : v);

function flatten(value: unknown, path: string, out: Map<string, string>, depth = 0): void {
  if (depth > 40) { out.set(path || '$', '…'); return; }
  if (Array.isArray(value)) {
    if (value.length === 0) out.set(path || '$', '[]');
    value.forEach((item, i) => flatten(item, `${path}[${i}]`, out, depth + 1));
  } else if (value !== null && typeof value === 'object') {
    const keys = Object.keys(value as object);
    if (keys.length === 0) out.set(path || '$', '{}');
    for (const k of keys) flatten((value as Record<string, unknown>)[k], path ? `${path}.${k}` : k, out, depth + 1);
  } else out.set(path || '$', JSON.stringify(value));
}

function diffMaps(a: Map<string, string>, b: Map<string, string>): { lines: DiffLine[]; truncated: boolean } {
  const lines: DiffLine[] = [];
  let truncated = false;
  const push = (line: DiffLine) => { if (lines.length >= MAX_DIFF_LINES) truncated = true; else lines.push(line); };
  for (const [path, before] of a) {
    if (!b.has(path)) push({ kind: 'removed', path, before: clip(before) });
    else if (b.get(path) !== before) push({ kind: 'changed', path, before: clip(before), after: clip(b.get(path) as string) });
  }
  for (const [path, after] of b) if (!a.has(path)) push({ kind: 'added', path, after: clip(after) });
  return { lines, truncated };
}

function lineDiff(a: string[], b: string[]): { lines: DiffLine[]; truncated: boolean } {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length; let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
  const x = a.slice(start, endA); const y = b.slice(start, endB);
  const lines: DiffLine[] = [];
  let truncated = false;
  const push = (line: DiffLine) => { if (lines.length >= MAX_DIFF_LINES) truncated = true; else lines.push(line); };
  if (x.length * y.length > MAX_LCS_CELLS) {
    x.forEach((t, i) => push({ kind: 'removed', path: `line ${start + i + 1}`, before: clip(t) }));
    y.forEach((t, i) => push({ kind: 'added', path: `line ${start + i + 1}`, after: clip(t) }));
    return { lines, truncated };
  }
  const table: number[][] = Array.from({ length: x.length + 1 }, () => new Array<number>(y.length + 1).fill(0));
  for (let i = x.length - 1; i >= 0; i -= 1) for (let j = y.length - 1; j >= 0; j -= 1) table[i][j] = x[i] === y[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
  let i = 0; let j = 0;
  while (i < x.length || j < y.length) {
    if (i < x.length && j < y.length && x[i] === y[j]) { i += 1; j += 1; } else if (i < x.length && (j >= y.length || table[i + 1][j] >= table[i][j + 1])) { push({ kind: 'removed', path: `line ${start + i + 1}`, before: clip(x[i]) }); i += 1; } else { push({ kind: 'added', path: `line ${start + j + 1}`, after: clip(y[j]) }); j += 1; }
  }
  return { lines, truncated };
}

export function diffBodies(before: string | null, after: string | null): DiffResult {
  const a = before ?? ''; const b = after ?? '';
  if (a === b) return { mode: 'same', lines: [], truncated: false };
  try {
    const left = new Map<string, string>(); const right = new Map<string, string>();
    flatten(JSON.parse(a), '', left); flatten(JSON.parse(b), '', right);
    const { lines, truncated } = diffMaps(left, right);
    return { mode: lines.length || truncated ? 'json' : 'same', lines, truncated };
  } catch { /* not JSON on both sides: compare as text */ }
  const { lines, truncated } = lineDiff(a.split('\n'), b.split('\n'));
  return { mode: 'text', lines, truncated };
}

/** Headers compare by name, ignoring case; names that always differ between runs are not noise-filtered here. */
export function diffHeaders(before: Record<string, string> = {}, after: Record<string, string> = {}): DiffLine[] {
  const lower = (h: Record<string, string>) => new Map(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
  return diffMaps(lower(before), lower(after)).lines;
}
