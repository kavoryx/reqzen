// Pure helpers moved out of App.tsx (step S04). Code is unchanged; only `export` and imports were added.
import type { Operation } from '../types/api.ts';
import type { RequestBodyContract, RequestBodyDefinition, RequestBodyField, RequestBodyFile, RequestBodyFormat, RequestBodyMode } from '../types/request.ts';
import { arrayOf, record } from '../bridge.ts';

export function bodyMediaTypesForOperation(operation?: Operation | Record<string, unknown> | null): RequestBodyContract {
  const operationDetail = operation
    && 'definition' in operation
    && record(operation.definition)
    ? record(record(operation.definition).operation)
    : record(operation);
  const requestBody = record(operationDetail.requestBody);
  const content = record(requestBody.content);
  const mediaTypes = Object.keys(content);
  const entries = mediaTypes.map((mediaType) => ({ mediaType, value: record(content[mediaType]) }));
  const preferred = entries.find(({ mediaType }) => mediaType === 'application/json')
    || entries.find(({ mediaType }) => mediaType.endsWith('+json'))
    || entries[0];
  return {
    required: requestBody.required === true,
    mediaTypes,
    recommendedMediaType: preferred?.mediaType || '',
    schema: preferred?.value.schema,
    example: preferred?.value.example,
  };
}

export function formatForMediaType(mediaType: string): RequestBodyFormat {
  const value = mediaType.toLowerCase();
  if (value.includes('json')) return 'json';
  if (value.includes('xml')) return 'xml';
  if (value.includes('javascript')) return 'javascript';
  if (value.includes('html')) return 'html';
  if (value.startsWith('text/')) return 'text';
  return 'custom';
}

export function mediaTypeForFormat(format: RequestBodyFormat, current = ''): string {
  if (format === 'json') return current.includes('json') ? current : 'application/json';
  if (format === 'xml') return current.includes('xml') ? current : 'application/xml';
  if (format === 'javascript') return 'application/javascript';
  if (format === 'html') return 'text/html; charset=utf-8';
  if (format === 'text') return 'text/plain; charset=utf-8';
  return current;
}

export function emptyRequestBody(mode: RequestBodyMode = 'none', mediaType = ''): RequestBodyDefinition {
  return {
    mode,
    mediaType,
    format: formatForMediaType(mediaType),
    value: '',
    fields: [],
    multipartFields: [],
    file: null,
    query: '',
    variables: '{}',
  };
}

export function legacyRequestBody(value: unknown, explicitMediaType = ''): RequestBodyDefinition {
  if (value && typeof value === 'object' && 'mode' in value) {
    const raw = record(value);
    const mode = ['none', 'raw', 'form-urlencoded', 'multipart', 'binary', 'graphql'].includes(String(raw.mode))
      ? String(raw.mode) as RequestBodyMode : 'raw';
    return {
      mode,
      mediaType: typeof raw.mediaType === 'string' ? raw.mediaType : explicitMediaType,
      format: ['json', 'xml', 'text', 'javascript', 'html', 'custom'].includes(String(raw.format))
        ? String(raw.format) as RequestBodyFormat : formatForMediaType(String(raw.mediaType || explicitMediaType)),
      value: typeof raw.value === 'string' ? raw.value : typeof raw.body === 'string' ? raw.body : '',
      fields: arrayOf<RequestBodyField>(raw.fields),
      multipartFields: arrayOf<RequestBodyField & { kind: 'text' | 'file'; file?: RequestBodyFile }>(raw.multipartFields),
      file: record(raw.file) && typeof raw.file === 'object' ? raw.file as unknown as RequestBodyFile : null,
      query: typeof raw.query === 'string' ? raw.query : '',
      variables: typeof raw.variables === 'string' ? raw.variables : '{}',
    };
  }
  const text = typeof value === 'string' ? value : '';
  const inferred = text.trim() ? (() => {
    try { JSON.parse(text); return 'application/json'; } catch { return explicitMediaType || 'text/plain; charset=utf-8'; }
  })() : explicitMediaType;
  return { ...emptyRequestBody(text ? 'raw' : 'none', inferred), value: text };
}

export function resolveRequestBodyVariables(body: RequestBodyDefinition, resolve: (value: string) => string): RequestBodyDefinition {
  return {
    ...body,
    mediaType: resolve(body.mediaType),
    value: resolve(body.value),
    fields: body.fields.map((field) => ({ ...field, key: resolve(field.key), value: resolve(field.value) })),
    multipartFields: body.multipartFields.map((field) => ({
      ...field,
      key: resolve(field.key),
      value: resolve(field.value),
    })),
    query: resolve(body.query),
    variables: resolve(body.variables),
  };
}

export function customRequestContentType(headers: unknown): string {
  if (typeof headers === 'string') {
    const line = headers.split(/\r?\n/).find((value) => /^\s*content-type\s*:/i.test(value));
    return line ? line.slice(line.indexOf(':') + 1).trim() : '';
  }
  const values = arrayOf<Record<string, unknown>>(headers)
    .filter((header) => header.enabled !== false && String(header.key || '').toLowerCase() === 'content-type')
    .map((header) => String(header.value || '').trim());
  return values[values.length - 1] || '';
}

export function requestBodyFromOperation(operation: Operation): RequestBodyDefinition {
  const methodSupportsBody = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(operation.httpMethod);
  if (!methodSupportsBody) return emptyRequestBody();
  const contract = bodyMediaTypesForOperation(operation);
  const mediaType = contract.recommendedMediaType || 'application/json';
  if (mediaType === 'application/x-www-form-urlencoded') return emptyRequestBody('form-urlencoded', mediaType);
  if (mediaType === 'multipart/form-data' || mediaType.startsWith('multipart/')) return emptyRequestBody('multipart', mediaType);
  if (mediaType === 'application/octet-stream') return emptyRequestBody('binary', mediaType);
  const body = emptyRequestBody('raw', mediaType);
  const example = contract.example;
  if (example !== undefined) body.value = typeof example === 'string' ? example : JSON.stringify(example, null, 2);
  else if (body.format === 'json') body.value = JSON.stringify(schemaExample(contract.schema), null, 2);
  return body;
}

export function requestBodyFromHistory(value: unknown, fallback: RequestBodyDefinition): RequestBodyDefinition {
  const data = record(value);
  const mode = ['none', 'raw', 'form-urlencoded', 'multipart', 'binary', 'graphql'].includes(String(data.mode))
    ? data.mode as RequestBodyMode
    : fallback.mode;
  const format = ['json', 'xml', 'text', 'javascript', 'html', 'custom'].includes(String(data.format))
    ? data.format as RequestBodyFormat
    : fallback.format;
  const field = (item: unknown): RequestBodyField => {
    const saved = record(item);
    return {
      key: typeof saved.key === 'string' ? saved.key : typeof saved.name === 'string' ? saved.name : '',
      value: typeof saved.value === 'string' ? saved.value : '',
      enabled: saved.enabled !== false,
    };
  };
  const savedFile = (item: unknown): RequestBodyFile | null => {
    const saved = record(item);
    return typeof saved.name === 'string' ? {
      id: typeof saved.id === 'string' ? saved.id : '',
      name: saved.name,
      size: typeof saved.size === 'number' ? saved.size : 0,
      contentType: typeof saved.contentType === 'string' ? saved.contentType : 'application/octet-stream',
    } : null;
  };
  return {
    ...fallback,
    mode,
    mediaType: typeof data.mediaType === 'string' ? data.mediaType : fallback.mediaType,
    format,
    value: typeof data.value === 'string' ? data.value : fallback.value,
    fields: Array.isArray(data.fields) ? arrayOf<unknown>(data.fields).map(field) : fallback.fields,
    multipartFields: Array.isArray(data.multipartFields)
      ? arrayOf<unknown>(data.multipartFields).map((item) => {
        const saved = record(item);
        return {
          ...field(saved),
          kind: saved.kind === 'file' ? 'file' as const : 'text' as const,
          file: saved.kind === 'file' ? savedFile(saved.file) || undefined : undefined,
        };
      })
      : fallback.multipartFields,
    file: savedFile(data.file),
    query: typeof data.query === 'string' ? data.query : fallback.query,
    variables: typeof data.variables === 'string' ? data.variables : fallback.variables,
  };
}

export function effectiveBodyMediaType(body: RequestBodyDefinition): string {
  if (body.mode === 'none') return '';
  if (body.mode === 'form-urlencoded') return 'application/x-www-form-urlencoded';
  if (body.mode === 'multipart') return 'multipart/form-data';
  if (body.mode === 'graphql') return 'application/json';
  if (body.mode === 'binary') return body.mediaType || 'application/octet-stream';
  if (body.mediaType) return body.mediaType || mediaTypeForFormat(body.format, body.mediaType);
  if (body.mode === 'raw' && body.value.trim()) {
    try { JSON.parse(body.value); return 'application/json'; } catch {
      const value = body.value.trim();
      if (value.startsWith('<') && value.endsWith('>')) return 'application/xml';
    }
  }
  return mediaTypeForFormat(body.format, body.mediaType) || 'text/plain; charset=utf-8';
}

export function mediaTypeBase(value: string): string {
  return value.split(';', 1)[0].trim().toLowerCase();
}

export function requestBodyText(body: RequestBodyDefinition): string {
  if (body.mode === 'raw') return body.value;
  if (body.mode === 'form-urlencoded') return body.fields.filter((field) => field.enabled && field.key)
    .map((field) => `${field.key}=${field.value}`).join('&');
  if (body.mode === 'graphql') return graphqlBodyValue(body);
  return '';
}

export function graphqlBodyValue(body: RequestBodyDefinition): string {
  let variables: unknown = {};
  try { variables = JSON.parse(body.variables || '{}'); } catch { variables = {}; }
  // A named operation ("query Orders(...)") sends its name too, so servers with several operations in one document pick the right one.
  const named = /^\s*(?:query|mutation|subscription)\s+([_A-Za-z][_0-9A-Za-z]*)/.exec(body.query || '');
  return JSON.stringify(named ? { query: body.query, variables, operationName: named[1] } : { query: body.query, variables });
}

export function schemaExample(schemaValue: unknown): unknown {
  const schema = record(schemaValue);
  const type = typeof schema.type === 'string' ? schema.type : schema.properties ? 'object' : undefined;
  if (schema.example !== undefined) return schema.example;
  if (Array.isArray(schema.enum) && schema.enum.length) return schema.enum[0];
  if (schema.default !== undefined) return schema.default;
  if (type === 'array') return [schemaExample(schema.items)];
  if (type === 'object') {
    return Object.fromEntries(Object.entries(record(schema.properties)).map(([name, child]) => [name, schemaExample(child)]));
  }
  if (type === 'integer' || type === 'number') return 0;
  if (type === 'boolean') return false;
  return schema.format === 'date-time' ? new Date().toISOString() : schema.format === 'date' ? new Date().toISOString().slice(0, 10) : '';
}

export function parseCustomRequestHeaders(value: string): Array<{ key: string; value: string; enabled: boolean }> {
  return value.split(/\r?\n/).flatMap((line) => {
    const separator = line.indexOf(':');
    if (separator <= 0) return [];
    const key = line.slice(0, separator).trim();
    return key ? [{ key, value: line.slice(separator + 1).trim(), enabled: true }] : [];
  });
}

export function customRequestHeaderText(headers: unknown): string {
  return arrayOf<Record<string, unknown>>(headers)
    .filter((header) => header.enabled !== false && typeof header.key === 'string')
    .map((header) => `${header.key}: ${String(header.value || '')}`)
    .join('\n');
}
