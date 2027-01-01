// Pure helpers moved out of App.tsx (step S04). Code is unchanged; only `export` and imports were added.
import { apiIdOf } from './apiId.ts';
import { defaultApiFields } from '../constants/apiFields.ts';
import type { ApiFieldDefinition, ApiParameter, CustomFieldDefinition, GraphqlSchema, Operation, Snapshot } from '../types/api.ts';
import type { Environment, LibraryItem } from '../types/workspace.ts';
import { arrayOf, record } from '../bridge.ts';

export function isOperation(value: unknown): value is Operation {
  const item = record(value);
  return typeof item.operationId === 'string'
    && typeof item.httpMethod === 'string'
    && typeof item.pathTemplate === 'string'
    && typeof item.serviceName === 'string';
}

function isGraphqlSchema(value: unknown): value is GraphqlSchema {
  const types = record(value).types;
  return Boolean(types) && typeof types === 'object' && !Array.isArray(types);
}

export function parseSnapshot(text: string): Snapshot {
  const parsed: unknown = JSON.parse(text);
  const data = record(parsed);
  if (data.format !== 'api-explorer-snapshot'
    || !Array.isArray(data.operations)
    || !Array.isArray(data.services)) {
    throw new Error('This file is not a supported Reqzen API snapshot.');
  }
  const operations = data.operations.filter(isOperation);
  const services = arrayOf<Record<string, unknown>>(data.services)
    .filter((service) => typeof service.name === 'string')
    .map((service) => ({
      serviceId: typeof service.serviceId === 'string' ? service.serviceId : String(service.name),
      name: String(service.name),
      // The GraphQL builder needs the schema types stored with the service (step S27).
      ...(isGraphqlSchema(service.graphqlSchema) ? { graphqlSchema: service.graphqlSchema } : {}),
    }));
  return {
    format: 'api-explorer-snapshot',
    services,
    operations,
    environments: arrayOf<Environment>(data.environments),
    serviceOverrides: arrayOf<Record<string, unknown>>(data.serviceOverrides),
    customFieldDefinitions: arrayOf<CustomFieldDefinition>(data.customFieldDefinitions),
    apiFieldDefinitions: arrayOf<ApiFieldDefinition>(data.apiFieldDefinitions),
  };
}

export function fieldLabel(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function apiFieldsFor(snapshot: Snapshot): ApiFieldDefinition[] {
  const saved = new Map<string, ApiFieldDefinition>((snapshot.apiFieldDefinitions || []).map((field) =>
    [`${field.kind}:${field.key}`, field] as const));
  const available = new Map<string, ApiFieldDefinition>();
  for (const field of defaultApiFields) available.set(`${field.kind}:${field.key}`, saved.get(`${field.kind}:${field.key}`) || field);
  for (const operation of snapshot.operations) {
    for (const key of Object.keys(operation)) {
      if (key === 'customFields') continue;
      const id = `operation:${key}`;
      if (!available.has(id)) {
        available.set(id, saved.get(id) || { kind: 'operation', key, label: fieldLabel(key), visible: true });
      }
    }
  }
  for (const custom of snapshot.customFieldDefinitions) {
    const id = `custom:${custom.key}`;
    available.set(id, saved.get(id) || { kind: 'custom', key: custom.key, label: custom.label, visible: custom.visible });
  }
  const ordered: ApiFieldDefinition[] = [];
  for (const field of snapshot.apiFieldDefinitions || []) {
    const id = `${field.kind}:${field.key}`;
    const current = available.get(id);
    if (current) {
      ordered.push(current);
      available.delete(id);
    }
  }
  return [...ordered, ...available.values()];
}

export function fieldId(field: ApiFieldDefinition): string {
  return `${field.kind}:${field.key}`;
}

export function moveApiField(fields: ApiFieldDefinition[], sourceId: string, targetId: string): ApiFieldDefinition[] {
  const source = fields.findIndex((field) => fieldId(field) === sourceId);
  const target = fields.findIndex((field) => fieldId(field) === targetId);
  if (source < 0 || target < 0 || source === target) return fields;
  const next = [...fields];
  const [field] = next.splice(source, 1);
  next.splice(target, 0, field);
  return next;
}

export function apiFieldValue(operation: Operation, field: ApiFieldDefinition): string {
  if (field.kind === 'custom') return operation.customFields?.[field.key] || '—';
  const value = (operation as unknown as Record<string, unknown>)[field.key];
  if (field.key === 'contractVersion') return versionFor(operation);
  if (value === undefined || value === null || value === '') return '—';
  if (typeof value === 'object') {
    try {
      return JSON.stringify(value);
    } catch {
      return '[unavailable]';
    }
  }
  return String(value);
}

export function operationParameters(operation: Operation): ApiParameter[] {
  if (Array.isArray(operation.parameters)) return operation.parameters;
  const definition = record(operation.definition);
  const detail = record(definition.operation);
  const values = [
    ...arrayOf<ApiParameter>(definition.pathParameters),
    ...arrayOf<ApiParameter>(detail.parameters),
  ];
  return values.filter((parameter, index) => values.findIndex((other) =>
    other.name === parameter.name && other.in === parameter.in) === index);
}

export function requestBuilderParameters(operation: Operation, showHeaderParameters: boolean): ApiParameter[] {
  return operationParameters(operation).filter((parameter) =>
    parameter.in === 'path' || parameter.in === 'query' || (showHeaderParameters && parameter.in === 'header'));
}

export function libraryItem(operation: Operation): LibraryItem {
  const item: LibraryItem = {
    operationId: operation.operationId,
    serviceName: operation.serviceName,
    contractVersion: operation.contractVersion || '',
    httpMethod: operation.httpMethod,
    pathTemplate: operation.pathTemplate,
    summary: operation.summary || '',
    contextPath: '',
    defaultBody: '',
  };
  // Every GraphQL operation of a service is POST on the same address, so its type and field are what identify it.
  if (operation.protocol === 'graphql' && operation.graphql?.field) {
    return { ...item, protocol: 'graphql', operationType: operation.operationType || 'query', graphqlField: operation.graphql.field, apiId: apiIdOf(operation) };
  }
  return { ...item, apiId: apiIdOf(operation) };
}

export function sameLibraryItem(left: LibraryItem, right: LibraryItem): boolean {
  // The shared API id names an API (see lib/apiId.ts); older items without one fall back to the route and GraphQL field.
  const leftId = left.apiId || apiIdOf(left);
  const rightId = right.apiId || apiIdOf(right);
  return leftId === rightId;
}

/** Whether a catalog operation is the API a recent entry recorded. */
export function matchesRecent(operation: Operation, recent: { apiId?: string; operation: { method: string; path: string; serviceName?: string; contractVersion?: string; protocol?: string; operationType?: string; graphqlField?: string } }): boolean {
  const recorded = recent.apiId || apiIdOf(recent.operation);
  return apiIdOf(operation) === recorded;
}

/** The name shown for a saved API: "query items" for GraphQL, the address for everything else. */
export function libraryItemLabel(item: { protocol?: string; operationType?: string; graphqlField?: string; pathTemplate?: string; path?: string }): string {
  if (item.protocol === 'graphql' && item.graphqlField) return `${item.operationType || 'query'} ${item.graphqlField}`;
  return item.pathTemplate ?? item.path ?? '';
}

/** A list key that is unique per saved API: its shared API id. */
export function libraryItemKey(item: LibraryItem): string {
  return item.apiId || apiIdOf(item);
}

export function versionFor(operation: Operation): string {
  const explicit = operation.contractVersion?.trim();
  const fromPath = operation.pathTemplate.match(/\/v(\d+(?:\.\d+)*)/i);
  return explicit || (fromPath ? `v${fromPath[1]}` : '—');
}

export function routeUrl(operation: Operation, environment: Environment | undefined, values: Record<string, string>): string {
  let path = operation.pathTemplate;
  for (const [name, value] of Object.entries(values)) {
    const formatted = value.startsWith('{') && value.endsWith('}') ? value : encodeURIComponent(value);
    path = path.replaceAll(`{${name}}`, formatted);
  }
  const base = (environment?.baseUrl || '').replace(/\/+$/, '');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}
