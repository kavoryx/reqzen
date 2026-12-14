// Pure helpers moved out of App.tsx (step S04). Code is unchanged; only `export` and imports were added.
import { methods } from '../constants/http.ts';
import { emptyRequestBody, mediaTypeBase } from './requestBody.ts';
import type { RequestBodyDefinition } from '../types/request.ts';

export function parseCurlCommand(command: string): { name: string; method: string; url: string; auth: 'none' | 'bearer'; token: string; headers: string; body: RequestBodyDefinition } {
  const normalized = command
    .replace(/\\\r?\n/g, ' ')
    .replace(/^\s*curl(?:\.exe)?\s+/i, '')
    .trim();

  const urlMatch = normalized.match(/(?:https?:\/\/)[^\s'"<>]+|(?<!\S)'(https?:\/\/[^']+)'|(?<!\S)"(https?:\/\/[^"]+)"/i);
  let url = (urlMatch?.[1] || urlMatch?.[2] || urlMatch?.[0] || '').replace(/^['"]|['"]$/g, '');

  const methodMatch = normalized.match(/(?:-X|--request)\s+(["']?)(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\1/i);
  let method = methodMatch?.[2]?.toUpperCase() || '';
  const headers: string[] = [];
  const headerPattern = /(?:-H|--header)\s+(["'])(.*?)\1|(?:-H|--header)\s+([^\s]+)/gi;
  let headerMatch: RegExpExecArray | null;
  while ((headerMatch = headerPattern.exec(normalized)) !== null) {
    const header = headerMatch[2] || headerMatch[3];
    if (header) headers.push(header);
  }

  const optionValues = (pattern: RegExp) => {
    const values: string[] = [];
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(normalized)) !== null) values.push(match[2]);
    return values;
  };
  const dataValues = optionValues(/(?:-d|--data|--data-raw|--data-ascii)\s+(["'])([\s\S]*?)\1/gi);
  const jsonValues = optionValues(/--json\s+(["'])([\s\S]*?)\1/gi);
  const encodedValues = optionValues(/--data-urlencode\s+(["'])([\s\S]*?)\1/gi);
  const binaryMatch = normalized.match(/--data-binary\s+(["'])([\s\S]*?)\1/i);
  const formValues = optionValues(/(?:-F|--form)\s+(["'])([\s\S]*?)\1/gi);
  const contentType = headers.find((header) => /^Content-Type:/i.test(header))?.split(':').slice(1).join(':').trim() || '';
  let body = emptyRequestBody();
  if (formValues.length) {
    body = {
      ...emptyRequestBody('multipart', 'multipart/form-data'),
      multipartFields: formValues.map((item) => {
        const separator = item.indexOf('=');
        const key = separator >= 0 ? item.slice(0, separator) : item;
        const value = separator >= 0 ? item.slice(separator + 1) : '';
        return {
          kind: value.startsWith('@') ? 'file' as const : 'text' as const,
          key,
          value: value.startsWith('@') ? '' : value,
          enabled: true,
        };
      }),
    };
  } else if (binaryMatch?.[2]?.startsWith('@')) {
    body = emptyRequestBody('binary', contentType || 'application/octet-stream');
  } else if (encodedValues.length || (dataValues.length && mediaTypeBase(contentType) === 'application/x-www-form-urlencoded')) {
    body = {
      ...emptyRequestBody('form-urlencoded', 'application/x-www-form-urlencoded'),
      fields: [...encodedValues, ...dataValues].flatMap((item) => item.split('&')).map((item) => {
        const separator = item.indexOf('=');
        return { key: separator >= 0 ? item.slice(0, separator) : item, value: separator >= 0 ? item.slice(separator + 1) : '', enabled: true };
      }),
    };
  } else {
    const value = jsonValues.join('') || dataValues.join('&') || binaryMatch?.[2] || '';
    if (value || contentType || jsonValues.length) {
      body = { ...emptyRequestBody('raw', contentType || (jsonValues.length ? 'application/json' : 'text/plain; charset=utf-8')), value };
    }
  }
  if (!method) method = body.mode === 'none' ? 'GET' : 'POST';

  let auth: 'none' | 'bearer' = 'none';
  const authorization = headers.find((header) => /^Authorization:/i.test(header));
  const bearer = authorization?.match(/Bearer\s+(.+)/i)?.[1]?.trim() || '';
  if (bearer) auth = 'bearer';
  const requestHeaders = auth === 'bearer'
    ? headers.filter((header) => !/^Authorization:/i.test(header))
    : headers;

  let name = 'Imported curl request';
  try {
    if (url) {
      const parsed = new URL(url);
      name = `${method} ${parsed.pathname || '/'}`;
    }
  } catch {
    name = `${method} request`;
  }
  return {
    name,
    method: methods.includes(method) ? method : 'GET',
    url,
    auth,
    token: bearer,
    headers: requestHeaders.join('\n'),
    body,
  };
}
