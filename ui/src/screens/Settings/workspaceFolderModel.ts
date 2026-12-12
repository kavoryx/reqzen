// Plain-language summaries for the workspace folder panel (step S67). No file paths are ever shown, only counts and names.
export interface FolderCounts { environments: number; variables: number; requests: number; flows: number; overrides: number }

const noun = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function countsLine(counts: FolderCounts): string {
  const parts = [
    noun(counts.environments, 'environment', 'environments'), noun(counts.variables, 'variable', 'variables'), noun(counts.requests, 'request', 'requests'),
    noun(counts.flows, 'flow', 'flows'), noun(counts.overrides, 'edit to a scanned API', 'edits to scanned APIs'),
  ];
  return parts.join(', ');
}

export function exportLine(result: { written: number; unchanged: number; removed: number; omitted: string[] }): string {
  const base = result.written === 0 && result.removed === 0
    ? 'Nothing changed in the folder.'
    : `${noun(result.written, 'file', 'files')} written, ${result.unchanged} unchanged${result.removed ? `, ${noun(result.removed, 'old file', 'old files')} removed` : ''}.`;
  return result.omitted.length ? `${base} Left out because they looked like secrets: ${result.omitted.join(', ')}.` : base;
}

export function importLine(result: { added: number; updated: number; skipped: number; overrides: { applied: number; notInCatalog: number } }): string {
  const parts = [`${result.added} added`, `${result.updated} updated`, `${result.skipped} already there`];
  if (result.overrides.applied) parts.push(noun(result.overrides.applied, 'API edit applied', 'API edits applied'));
  if (result.overrides.notInCatalog) parts.push(`${noun(result.overrides.notInCatalog, 'API edit', 'API edits')} waiting for a catalog that has them`);
  return `${parts.join(', ')}.`;
}

export interface RescanReport { added?: number; orphaned?: number; conflicts?: number; converged?: number; codeChanged?: number; preserved?: number }

export function rescanLine(report: RescanReport | null): string {
  if (!report) return 'No rescan since Reqzen started.';
  const parts = [
    report.added ? `${noun(report.added, 'new API', 'new APIs')}` : '', report.orphaned ? `${noun(report.orphaned, 'API', 'APIs')} no longer found but kept` : '',
    report.conflicts ? `${noun(report.conflicts, 'edit', 'edits')} kept over a change in the code` : '', report.codeChanged ? `${noun(report.codeChanged, 'API', 'APIs')} changed in the code` : '',
    report.preserved ? `${noun(report.preserved, 'edit', 'edits')} preserved` : '',
  ].filter(Boolean);
  return parts.length ? `${parts.join('; ')}.` : 'The last rescan changed nothing that has your edits.';
}
