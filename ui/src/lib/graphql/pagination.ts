// Paging helpers for the GraphQL builder (step S30). Detects how a field pages and computes the next page's variables.
// "Fetch all" itself runs in the main process (lib/graphql/pagination.js), which re-checks the descriptor sent from here.
import type { GraphqlInfo, GraphqlSchema } from '../../types/api.ts';

export type PaginationDescriptor =
  | { kind: 'page'; rootField: string; pageArg: string; sizeArg?: string; contentField: string; defaults: { page: number; size: number | null } }
  | { kind: 'cursor'; rootField: string; firstArg?: string; afterArg: string; itemsField: 'edges' | 'nodes' };

export const FETCH_ALL_MAX_PAGES = 20;

/** Extra instructions for one send: fetch every page, or send with these variables (JSON text) instead of the form's. */
export interface SendOptions { fetchAll?: boolean; paginate?: PaginationDescriptor; variables?: string; introspect?: boolean; dataRun?: { dataId: string; stopOnFailure: boolean } }

const bareType = (typeRef: string): string => typeRef.replace(/[[\]!]/g, '');
const whole = (value: unknown): number | null => {
  const n = typeof value === 'string' || typeof value === 'number' ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 0 ? n : null;
};

/** The paging style of a field, from the scan (`paged`) or the schema (Relay-style first/after with pageInfo), or null. */
export function detectPagination(info: GraphqlInfo | undefined, schema: GraphqlSchema | null): PaginationDescriptor | null {
  if (!info) return null;
  const arg = (name: string) => info.arguments.find((a) => a.name === name);
  if (info.paged && info.paged.pageArg && info.paged.contentField) {
    return {
      kind: 'page', rootField: info.field, pageArg: info.paged.pageArg, sizeArg: info.paged.sizeArg || undefined, contentField: info.paged.contentField,
      defaults: { page: whole(arg(info.paged.pageArg)?.default) ?? 0, size: info.paged.sizeArg ? whole(arg(info.paged.sizeArg)?.default) : null },
    };
  }
  const after = arg('after');
  const returnType = schema?.types[bareType(info.returnType || '')];
  if (after && returnType?.fields) {
    const names = new Set(returnType.fields.map((f) => f.name));
    if (names.has('pageInfo') && (names.has('edges') || names.has('nodes'))) {
      return { kind: 'cursor', rootField: info.field, afterArg: 'after', ...(arg('first') ? { firstArg: 'first' } : {}), itemsField: names.has('edges') ? 'edges' : 'nodes' };
    }
  }
  return null;
}

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v);

function parseBody(body: unknown): Record<string, unknown> | null {
  if (isObject(body)) return body;
  if (typeof body !== 'string') return null;
  try { const parsed: unknown = JSON.parse(body); return isObject(parsed) ? parsed : null; } catch { return null; }
}

export type NextPage = { variables: Record<string, unknown> } | { none: string };

/** Variables for the page after the one shown, or a reason there is none. */
export function nextPageVariables(descriptor: PaginationDescriptor, variables: Record<string, unknown>, responseBody: unknown): NextPage {
  const body = parseBody(responseBody);
  const data = body && isObject(body.data) ? body.data : null;
  const root = data && isObject(data[descriptor.rootField]) ? data[descriptor.rootField] as Record<string, unknown> : null;
  if (!root) return { none: 'Send the request first.' };
  if (descriptor.kind === 'page') {
    const content = root[descriptor.contentField];
    if (!Array.isArray(content) || content.length === 0) return { none: 'This is the last page.' };
    const page = Number.isInteger(variables[descriptor.pageArg]) ? variables[descriptor.pageArg] as number : descriptor.defaults.page;
    const sizeValue = descriptor.sizeArg ? variables[descriptor.sizeArg] : undefined;
    const size = Number.isInteger(sizeValue) ? sizeValue as number : descriptor.defaults.size;
    if (Number.isInteger(root.totalPages)) {
      if (page + 1 >= (root.totalPages as number)) return { none: 'This is the last page.' };
    } else if (size !== null && size > 0 && content.length < size) {
      return { none: 'This is the last page.' };
    }
    return { variables: { ...variables, [descriptor.pageArg]: page + 1 } };
  }
  const info = root.pageInfo;
  if (!isObject(info) || typeof info.hasNextPage !== 'boolean') return { none: 'Add pageInfo { hasNextPage endCursor } to the fields to continue.' };
  if (!info.hasNextPage) return { none: 'This is the last page.' };
  if (typeof info.endCursor !== 'string' || !info.endCursor) return { none: 'The server did not return an end cursor.' };
  return { variables: { ...variables, [descriptor.afterArg]: info.endCursor } };
}

const STOP_MESSAGES: Record<string, string> = {
  done: 'All pages were fetched.',
  cap: `Stopped at the ${FETCH_ALL_MAX_PAGES}-page limit. More data may be available.`,
  cancelled: 'Cancelled. Showing the pages fetched so far.',
  error: 'A page failed. Showing the pages fetched before it.',
  size: 'Stopped because the combined result became too large.',
  'no-page-info': 'Could not tell whether more pages exist. Include pageInfo { hasNextPage endCursor } in the fields, or a page size.',
  'no-data': 'The response had no data to continue from.',
  stuck: 'Stopped because the server returned the same cursor again.',
};

export function pagingSummary(pagination: { pages?: unknown; stoppedBecause?: unknown } | null | undefined): string {
  if (!pagination || typeof pagination.pages !== 'number') return '';
  const reason = typeof pagination.stoppedBecause === 'string' ? STOP_MESSAGES[pagination.stoppedBecause] || '' : '';
  return `Fetched ${pagination.pages} page${pagination.pages === 1 ? '' : 's'}. ${reason}`.trim();
}
