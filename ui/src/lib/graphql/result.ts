// Reading a GraphQL response for display (step S29). Pure functions.

export interface GraphqlError { message: string; path: string; code: string }
export interface ParsedGraphqlResult { data: unknown; errors: GraphqlError[]; hasData: boolean; valid: boolean }
export type GraphqlResultClass = 'success' | 'partial' | 'failed';

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value : value == null ? '' : String(value)).slice(0, max);

export function parseGraphqlResult(body: unknown): ParsedGraphqlResult {
  let value: unknown = body;
  if (typeof body === 'string') {
    const trimmed = body.trim();
    if (!trimmed.startsWith('{')) return { data: null, errors: [], hasData: false, valid: false };
    try { value = JSON.parse(trimmed); } catch { return { data: null, errors: [], hasData: false, valid: false }; }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { data: null, errors: [], hasData: false, valid: false };
  const record = value as Record<string, unknown>;
  const errors: GraphqlError[] = (Array.isArray(record.errors) ? record.errors : []).slice(0, 50).map((item) => {
    const error = item && typeof item === 'object' ? item as Record<string, unknown> : {};
    const extensions = error.extensions && typeof error.extensions === 'object' ? error.extensions as Record<string, unknown> : {};
    return {
      message: text(typeof item === 'string' ? item : error.message || 'Unknown error', 500),
      path: Array.isArray(error.path) ? error.path.map((part) => text(part, 60)).join('.') : '',
      code: text(extensions.code, 80),
    };
  });
  const data = record.data;
  const hasData = data != null && (typeof data !== 'object' || Array.isArray(data) || Object.values(data as object).some((part) => part != null));
  return { data: data ?? null, errors, hasData, valid: true };
}

/** Same rule as the main process: errors with data = partial, errors without = failed, no data = failed. */
export function graphqlResultClass(status: number | null | undefined, parsed: ParsedGraphqlResult): GraphqlResultClass {
  if (typeof status !== 'number' || status >= 400 || !parsed.valid) return 'failed';
  if (parsed.errors.length > 0) return parsed.hasData ? 'partial' : 'failed';
  return parsed.hasData ? 'success' : 'failed';
}

export const GRAPHQL_CLASS_LABEL: Record<GraphqlResultClass, string> = { success: 'Success', partial: 'Partial', failed: 'Failed' };
