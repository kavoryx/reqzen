// The same api id as lib/apiId.js (see the comment there). A shared list of test values keeps the two in step.
function normalizePath(value: string): string {
  const noQuery = String(value || '').trim().split(/[?#]/, 1)[0];
  const normalized = noQuery.replace(/\{[^/}]+\}/g, '{}').replace(/\/+/g, '/');
  return normalized.length > 1 ? normalized.replace(/\/$/, '') : normalized || '/';
}

export function hash53(text: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

const text = (value: unknown): string => String(value == null ? '' : value).trim();

export interface ApiLike {
  serviceName?: string;
  serviceId?: string;
  contractVersion?: string;
  protocol?: string;
  operationType?: string;
  graphqlField?: string;
  graphql?: { field?: string };
  httpMethod?: string;
  method?: string;
  pathTemplate?: string;
  path?: string;
}

export function apiIdOf(api: ApiLike | null | undefined): string {
  const a: ApiLike = api || {};
  const service = text(a.serviceName) || text(a.serviceId);
  const version = text(a.contractVersion);
  const graphqlField = text(a.graphqlField || a.graphql?.field);
  const canonical = a.protocol === 'graphql' && graphqlField
    ? ['graphql', service, text(a.operationType || 'query').toLowerCase(), graphqlField, version]
    : ['rest', service, text(a.httpMethod || a.method).toUpperCase(), normalizePath(a.pathTemplate || a.path || ''), version];
  return `api_${hash53(canonical.join('\u001f')).toString(36).padStart(11, '0')}`;
}
