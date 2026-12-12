// Catalog helpers for GraphQL operations (step S26). Pure functions; REST operations pass through unchanged.
import type { GraphqlInfo, Operation } from '../types/api.ts';

export type ProtocolFilter = 'all' | 'rest' | 'graphql';

export const isGraphql = (operation: Operation): boolean => operation.protocol === 'graphql';

/** What the catalog shows in the badge column: the HTTP method for REST, QUERY / MUTATION / SUBSCRIPTION for GraphQL. */
export function kindLabel(operation: Operation): string {
  if (!isGraphql(operation)) return operation.httpMethod;
  const type = String(operation.operationType || 'query').toUpperCase();
  return type === 'MUTATION' || type === 'SUBSCRIPTION' ? type : 'QUERY';
}

export const graphqlInfo = (operation: Operation): GraphqlInfo | null => (isGraphql(operation) && operation.graphql ? operation.graphql : null);

export function permissionsOf(operation: Operation): string[] {
  const info = graphqlInfo(operation);
  return info ? info.permissions : [];
}

/** Operations whose permission is known (or computed at runtime) are the ones a user may lack access to. */
export function needsPermission(operation: Operation): boolean {
  const info = graphqlInfo(operation);
  if (!info) return false;
  return info.permissions.length > 0 || info.dynamicPermission || info.nestedFieldPermissions.some((n) => n.permissions.length > 0 || n.dynamicPermission);
}

/** Extra text the catalog search reads: field, return type, argument names and permissions. Empty for REST. */
export function graphqlSearchText(operation: Operation): string {
  const info = graphqlInfo(operation);
  if (!info) return '';
  return [
    operation.operationType, info.field, info.returnType,
    ...info.arguments.map((a) => a.name),
    ...info.permissions,
    ...info.nestedFieldPermissions.flatMap((n) => n.permissions),
  ].join(' ');
}

export function matchesProtocol(operation: Operation, filter: ProtocolFilter): boolean {
  if (filter === 'all') return true;
  return filter === 'graphql' ? isGraphql(operation) : !isGraphql(operation);
}

export function applyCatalogFilters(operations: Operation[], filter: ProtocolFilter, permissionOnly: boolean): Operation[] {
  return operations.filter((operation) => matchesProtocol(operation, filter) && (!permissionOnly || needsPermission(operation)));
}

export function countByProtocol(operations: Operation[]): { rest: number; graphql: number } {
  let graphql = 0;
  for (const operation of operations) if (isGraphql(operation)) graphql += 1;
  return { rest: operations.length - graphql, graphql };
}

/** The identifier shown for an operation in the path column: the field for GraphQL, the path for REST. */
export function pathLabel(operation: Operation): string {
  const info = graphqlInfo(operation);
  return info ? info.field : operation.pathTemplate;
}
