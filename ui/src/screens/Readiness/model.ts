// Pure helpers and wording for the Agent readiness screen (step S46). No React and no calls to the main process.
export type Finding = { code: string; message: string };
export type CheckResult = { label: string; weight: number; score: number | null; findings: Finding[]; fixable: boolean };
export type OperationScore = { id: string; method: string; path: string; serviceName: string; score: number; grade: string; checks: Record<string, CheckResult> };
export type ServiceScore = { serviceName: string; score: number; grade: string; count: number; operations: OperationScore[] };
export type WorstOffender = { id: string; method: string; path: string; serviceName: string; score: number; grade: string; topFinding: string };
export type ReadinessReport = { overall: number; grade: string; operationCount: number; services: ServiceScore[]; worst: WorstOffender[] };
export type Change = { field: string; before: string; after: string };
export type Suggestion = { revisionId: string; method: string; path: string; origin: 'ai' | 'template'; aiGenerated: boolean; edit: Record<string, unknown>; changes: Change[]; diff: string; scoreBefore: number; scoreAfter: number; accepted?: boolean };
export type AcceptedInfo = Record<string, { origin: string; acceptedAt: string }>;

export const readinessStrings = {
  title: 'Agent readiness',
  detail: 'How well an AI agent could use your APIs from their documentation. Scoring works offline. Suggestions are only proposals until you accept them.',
  worst: 'Lowest scores',
  suggest: 'Suggest fixes',
  useAi: 'Use my AI model for wording (otherwise factual wording from the contract)',
  accept: 'Accept',
  dismiss: 'Dismiss',
  undo: 'Undo',
  exports: 'Export',
  none: 'No operations in the catalog yet. Scan a project or open the sample first.',
};

/** "Ready", "Needs work" or "Not ready", as a class name that is also a word: colour is never the only signal. */
export const gradeClass = (grade: string): string => (grade === 'Ready' ? 'ready' : grade === 'Needs work' ? 'work' : 'not-ready');
export const formatScore = (score: number): string => (Number.isInteger(score) ? String(score) : score.toFixed(1));

/** The label for how a suggestion came about. A suggestion is never called reviewed until it is accepted. */
export function originLabel(s: Pick<Suggestion, 'aiGenerated' | 'accepted'>): string {
  if (s.accepted) return s.aiGenerated ? 'AI-written, accepted by you' : 'Accepted by you';
  return s.aiGenerated ? 'AI-generated, not applied' : 'Suggested wording from the contract, not applied';
}

/** Check rows in the fixed weight order, with the checks that do not apply left out. */
export function checkRows(op: OperationScore): Array<{ key: string; label: string; percent: number; weight: number; findings: string[]; fixable: boolean }> {
  return Object.entries(op.checks)
    .filter(([, c]) => c.score !== null)
    .sort((a, b) => b[1].weight - a[1].weight)
    .map(([key, c]) => ({ key, label: c.label, percent: Math.round((c.score as number) * 100), weight: c.weight, findings: c.findings.map((f) => f.message), fixable: c.fixable }));
}

/** Whether a fix can be suggested for this operation: some fixable check is below full marks. */
export const hasFixable = (op: OperationScore): boolean => Object.values(op.checks).some((c) => c.fixable && c.score !== null && c.score < 1);

/** The operation with this id inside a report, or null. */
export function findOperation(report: ReadinessReport | null, id: string): OperationScore | null {
  if (!report) return null;
  for (const s of report.services) { const hit = s.operations.find((o) => o.id === id); if (hit) return hit; }
  return null;
}

/** A file name safe to offer for a download. */
export const safeFileName = (name: string): string => name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 80) || 'export.txt';
