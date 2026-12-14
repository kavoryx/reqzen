// Types and small helpers for the schema drift report shown after "Fetch schema" (step S31). The comparison itself runs in the main process.
export interface DriftFinding { severity: 'breaking' | 'non-breaking' | 'info'; kind: string; path: string; message: string; from?: string; to?: string }
export interface DriftReport { findings: DriftFinding[]; summary: { breaking: number; nonBreaking: number; info: number; otherOnlyTypes: number } }
export interface SchemaFetchResult {
  ok: boolean;
  problems?: string[];
  cancelled?: boolean;
  fetchedAt?: string;
  previousFetchedAt?: string;
  truncated?: boolean;
  counts?: { types: number; queries: number; mutations: number; subscriptions: number };
  drift?: { scanned: DriftReport | null; previous: DriftReport | null };
}

/** The operations the main process needs to compare root fields: a minimal copy, without lints or source locations. */
export function scannedOperationsFor(operations: Array<{ protocol?: string; serviceId?: string; operationType?: string; graphql?: { field: string; returnType: string; returnTypeRef?: string; returnTypeShape?: { list: boolean; nonNull: boolean }; arguments: Array<{ name: string; type: string; typeRef?: string; default?: string | null }> } }>, serviceId: string | undefined) {
  return operations
    .filter((operation) => operation.protocol === 'graphql' && operation.graphql && operation.serviceId === serviceId)
    .map((operation) => ({
      operationType: operation.operationType,
      graphql: {
        field: operation.graphql!.field,
        returnType: operation.graphql!.returnType,
        returnTypeRef: operation.graphql!.returnTypeRef,
        returnTypeShape: operation.graphql!.returnTypeShape,
        arguments: operation.graphql!.arguments.map((arg) => ({ name: arg.name, type: arg.type, typeRef: arg.typeRef, default: arg.default ?? null })),
      },
    }));
}

export function driftHeadline(report: DriftReport | null | undefined): string {
  if (!report) return '';
  const { breaking, nonBreaking, info } = report.summary;
  if (breaking + nonBreaking + info === 0) return 'No differences.';
  const parts = [];
  if (breaking) parts.push(`${breaking} breaking`);
  if (nonBreaking) parts.push(`${nonBreaking} non-breaking`);
  if (info) parts.push(`${info} note${info === 1 ? '' : 's'}`);
  return parts.join(', ');
}
