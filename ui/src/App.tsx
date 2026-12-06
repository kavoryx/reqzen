import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type TextareaHTMLAttributes } from 'react';
import {
  arrayOf,
  errorMessage,
  record,
  type Platform,
} from './bridge';
import { parseTokenCurl, tokenCurl, type TokenCurlConfig } from './tokenCurl.mjs';
import { resolveVariables, type ResponseMapping } from './requestVariables.mjs';
import {
  combinedSearchScore, DEFAULT_SEARCH_INSTRUCTIONS, inApiSearchScope, matchesApiSearchIntent,
  rankApiSearch, requestValuesFromDocument, scoreApiSearch, updateRequestValuesFromDocument,
} from './apiSearch.mjs';

type View = 'home' | 'catalog' | 'collections' | 'settings';
type LibraryTab = 'collections' | 'favorites' | 'recent' | 'saved-requests' | 'hidden-apis';
type SettingsSection = 'appearance' | 'shortcuts' | 'api-search' | 'contracts' | 'environments' | 'variables' | 'tokens' | 'ai' | 'documentation' | 'scan-rules' | 'privacy';
type Severity = 'success' | 'error' | 'info';
const defaultSettingsOrder: SettingsSection[] = [
  'appearance', 'shortcuts', 'api-search', 'contracts', 'environments',
  'tokens', 'variables', 'ai', 'scan-rules', 'documentation', 'privacy',
];

interface ApiParameter {
  name: string;
  in: string;
  required?: boolean;
  description?: string;
  schema?: { type?: string; enum?: unknown[] };
}

interface Operation {
  operationId: string;
  revisionId?: string;
  serviceId?: string;
  serviceName: string;
  contractVersion?: string;
  httpMethod: string;
  pathTemplate: string;
  summary?: string;
  description?: string;
  schemaComplete?: boolean;
  deprecated?: boolean;
  hidden?: boolean;
  internal?: boolean;
  visibility?: 'PUBLIC' | 'INTERNAL' | 'HIDDEN';
  lifecycleStatus?: 'ACTIVE' | 'DEPRECATED';
  definition?: Record<string, unknown>;
  parameters?: ApiParameter[];
  customFields?: Record<string, string>;
  documentationSource?: 'spec' | 'local' | 'openai' | 'claude' | 'template';
}

type RequestBodyMode = 'none' | 'raw' | 'form-urlencoded' | 'multipart' | 'binary' | 'graphql';
type RequestBodyFormat = 'json' | 'xml' | 'text' | 'javascript' | 'html' | 'custom';

interface RequestBodyField {
  key: string;
  value: string;
  enabled: boolean;
}

interface RequestBodyFile {
  id: string;
  name: string;
  size: number;
  contentType: string;
}

interface RequestBodyDefinition {
  mode: RequestBodyMode;
  mediaType: string;
  format: RequestBodyFormat;
  value: string;
  fields: RequestBodyField[];
  multipartFields: Array<RequestBodyField & { kind: 'text' | 'file'; file?: RequestBodyFile }>;
  file: RequestBodyFile | null;
  query: string;
  variables: string;
}

interface RequestBodyContract {
  required: boolean;
  mediaTypes: string[];
  recommendedMediaType: string;
  schema: unknown;
  example: unknown;
}

interface CustomFieldDefinition {
  key: string;
  label: string;
  visible: boolean;
}

interface ApiFieldDefinition {
  kind: 'operation' | 'custom';
  key: string;
  label: string;
  visible: boolean;
}

interface Service {
  serviceId: string;
  name: string;
}

interface Environment {
  id?: string;
  environmentId?: string;
  name: string;
  baseUrl: string;
  production?: boolean;
  enabled?: boolean;
  yours?: boolean;
  overridden?: boolean;
}

interface Snapshot {
  format?: string;
  services: Service[];
  operations: Operation[];
  environments: Environment[];
  serviceOverrides?: Array<Record<string, unknown>>;
  customFieldDefinitions: CustomFieldDefinition[];
  apiFieldDefinitions: ApiFieldDefinition[];
}

interface Variable {
  id: string;
  name: string;
  value: string;
  byEnvironment: Record<string, string>;
}

interface LibraryItem {
  operationId: string;
  serviceName: string;
  contractVersion: string;
  httpMethod: string;
  pathTemplate: string;
  summary: string;
  contextPath: string;
  defaultBody: string;
}

interface Library {
  favourites: LibraryItem[];
  collections: Array<{ id: string; name: string; items: LibraryItem[] }>;
  hiddenApis: LibraryItem[];
}

interface Preferences {
  mode: 'system' | 'light' | 'dark';
  palette: 'blue' | 'teal' | 'violet' | 'amber' | 'graphite';
  wrapText: boolean;
  columnWidths: number[] | null;
  textScale: number;
  shortcuts: Record<ShortcutAction, string>;
  acceptAllIncompleteContracts: boolean;
  acceptedIncompleteServices: string[];
  showHeaderParameters: boolean;
  useAccessTokenByDefault: boolean;
  apiSearch: {
    instructions: string;
  };
  requestHistory: {
    mode: 'local' | 'session';
    retentionDays: number;
    maxEntries: number;
    restoreLastExecution: boolean;
  };
  sidebar: {
    favouritesCollapsed: boolean;
    recentCollapsed: boolean;
  };
  settingsOrder: SettingsSection[];
}

interface WorkspaceSnapshot {
  id: string;
  name: string;
  createdAt?: string;
  operationCount: number;
  serviceCount: number;
}

interface RequestHistoryEntry {
  id: string;
  workspaceId: string;
  operationId: string;
  operation: {
    operationId: string;
    method: string;
    path: string;
    summary: string;
  };
  createdAt: string;
  environmentName: string;
  request?: {
    method: string;
    url: string;
    headers: Record<string, string>;
    body: string | null;
    bodyMetadata?: {
      mode: string;
      size: number;
      boundary?: string;
      file?: { name: string; size: number; contentType: string };
      files?: Array<{ name: string; fileName: string; size: number }>;
    };
    draft?: RequestExecutionDraft | null;
  };
  response?: {
    status: number | null;
    headers: Record<string, string>;
    body: string | null;
    durationMs: number | null;
    sizeBytes: number;
    problems: string[];
  };
  requestMethod?: string;
  requestUrl?: string;
  outcome: 'success' | 'http-error' | 'network-error' | 'validation-error';
  pinned: boolean;
}

interface RecentApi {
  key: string;
  historyId: string;
  workspaceId: string;
  operationId: string;
  operation: {
    operationId: string;
    serviceId: string;
    serviceName: string;
    contractVersion: string;
    method: string;
    path: string;
    summary: string;
  };
  createdAt: string;
  environmentName: string;
  status: number | null;
  outcome: RequestHistoryEntry['outcome'];
  snapshotName: string;
  available: boolean;
}

interface RequestExecutionDraft {
  environmentId: string;
  useAccessToken: boolean;
  acceptIncomplete: boolean;
  values: Record<string, string>;
  document: string;
  headers: string;
  body: RequestBodyDefinition;
}

interface TokenType {
  id: string;
  name: string;
  mode: 'request' | 'api';
  url?: string;
  method?: string;
  operation?: LibraryItem;
  tokenField?: string;
  auth?: 'none' | 'bearer' | 'basic';
  headers?: string;
  contentType?: 'json' | 'form';
  body?: string;
  basic?: string;
}

interface Project {
  name: string;
  path: string;
  absolute?: string;
  manifest?: string;
  languages?: string[];
  frameworks?: string[];
  operations?: number;
}

interface Notice {
  message: string;
  severity: Severity;
}

const defaultPreferences: Preferences = {
  mode: 'system',
  palette: 'blue',
  wrapText: false,
  columnWidths: null,
  textScale: 100,
  shortcuts: {
    command: 'Mod+K',
    settings: 'Mod+,',
    find: 'Mod+F',
    snapshot: 'Mod+O',
    newRequest: 'Mod+N',
    send: 'Mod+Enter',
  },
  acceptAllIncompleteContracts: false,
  acceptedIncompleteServices: [],
  showHeaderParameters: false,
  useAccessTokenByDefault: true,
  apiSearch: {
    instructions: DEFAULT_SEARCH_INSTRUCTIONS,
  },
  requestHistory: {
    mode: 'local',
    retentionDays: 30,
    maxEntries: 2000,
    restoreLastExecution: true,
  },
  sidebar: {
    favouritesCollapsed: false,
    recentCollapsed: false,
  },
  settingsOrder: [...defaultSettingsOrder],
};

type ShortcutAction = 'command' | 'settings' | 'find' | 'snapshot' | 'newRequest' | 'send';
const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];
type OverflowPreviewState = { text: string; left: number; top: number; width: number } | null;

function FullTextPreview() {
  const [preview, setPreview] = useState<OverflowPreviewState>(null);
  const hideTimer = useRef<number | null>(null);

  useEffect(() => {
    const clearHideTimer = () => {
      if (hideTimer.current !== null) {
        window.clearTimeout(hideTimer.current);
        hideTimer.current = null;
      }
    };
    const valueFor = (element: HTMLElement) => {
      if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return element.value;
      if (element instanceof HTMLSelectElement) return element.selectedOptions[0]?.textContent || '';
      return element.textContent || element.getAttribute('title') || '';
    };
    const show = (event: Event) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || target.closest('.full-text-preview')) return;
      if (target instanceof HTMLInputElement && target.type === 'password') return;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement
        || target.isContentEditable) return;
      const element = target.matches('code, small, strong, span, p, label')
        ? target
        : target.closest<HTMLElement>('code, small, strong, span, p, label');
      if (!element) return;
      const style = window.getComputedStyle(element);
      const hasValueOverflow = element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
        ? element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1
        : style.overflowX === 'hidden' || style.overflowY === 'hidden'
          ? element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1
          : false;
      if (!hasValueOverflow) return;
      const text = valueFor(element).trim();
      if (!text) return;
      clearHideTimer();
      const rect = element.getBoundingClientRect();
      const width = Math.min(520, Math.max(240, Math.round(rect.width)), window.innerWidth - 24);
      const left = Math.max(12, Math.min(window.innerWidth - width - 12, rect.left));
      const top = rect.bottom + 8 + 220 <= window.innerHeight ? rect.bottom + 8 : Math.max(12, rect.top - 228);
      setPreview({ text, left, top, width });
    };
    const hide = () => {
      clearHideTimer();
      hideTimer.current = window.setTimeout(() => setPreview(null), 120);
    };
    document.addEventListener('mouseover', show);
    document.addEventListener('focusin', show);
    document.addEventListener('mouseout', hide);
    document.addEventListener('focusout', hide);
    return () => {
      clearHideTimer();
      document.removeEventListener('mouseover', show);
      document.removeEventListener('focusin', show);
      document.removeEventListener('mouseout', hide);
      document.removeEventListener('focusout', hide);
    };
  }, []);

  if (!preview) return null;
  return (
    <div
      className="full-text-preview"
      role="tooltip"
      style={{ left: preview.left, top: preview.top, width: preview.width }}
      onMouseEnter={() => {
        if (hideTimer.current !== null) {
          window.clearTimeout(hideTimer.current);
          hideTimer.current = null;
        }
      }}
      onMouseLeave={() => setPreview(null)}
    >
      {preview.text}
    </div>
  );
}

function AutoGrowTextarea({ className = '', ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const textarea = ref.current;
    if (!textarea) return;
    textarea.style.height = '0px';
    textarea.style.height = `${Math.min(240, Math.max(58, textarea.scrollHeight))}px`;
  }, [props.value]);
  return <textarea ref={ref} className={`auto-grow-textarea ${className}`.trim()} {...props} />;
}

const shortcut = (platform: Platform, value: string) => value.split('+').map((key) =>
  key === 'Mod' ? (platform === 'mac' ? '⌘' : 'Ctrl')
    : key === 'Meta' ? (platform === 'mac' ? '⌘' : 'Win')
      : key === 'Ctrl' ? 'Ctrl'
        : key === 'Alt' ? (platform === 'mac' ? '⌥' : 'Alt')
          : key === 'Shift' ? (platform === 'mac' ? '⇧' : 'Shift') : key).join(platform === 'mac' ? ' ' : '+');

function matchesShortcut(event: KeyboardEvent, value: string): boolean {
  const parts = value.split('+');
  const key = parts.pop()?.toLowerCase();
  if (!key || event.key.toLowerCase() !== key) return false;
  const modifiers = new Set(parts);
  const mod = event.metaKey || event.ctrlKey;
  if (event.metaKey !== modifiers.has('Meta') && !modifiers.has('Mod')) return false;
  if (event.ctrlKey !== modifiers.has('Ctrl') && !modifiers.has('Mod')) return false;
  if (modifiers.has('Mod') && !mod) return false;
  if (event.altKey !== modifiers.has('Alt')) return false;
  if (event.shiftKey !== modifiers.has('Shift')) return false;
  return true;
}

function shortcutFromKeyboardEvent(event: KeyboardEvent): string | null {
  if (['Control', 'Meta', 'Alt', 'Shift'].includes(event.key)) return null;
  const parts: string[] = [];
  if ((event.metaKey || event.ctrlKey) && event.metaKey !== event.ctrlKey) parts.push('Mod');
  else {
    if (event.metaKey) parts.push('Meta');
    if (event.ctrlKey) parts.push('Ctrl');
  }
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  const key = event.key.length === 1 ? event.key.toUpperCase() : event.key;
  if (!/^(?:[A-Z0-9]|,|Enter)$/.test(key)) return null;
  parts.push(key);
  return parts.join('+');
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function prettyXml(value: string): string | null {
  const documentNode = new DOMParser().parseFromString(value, 'application/xml');
  if (documentNode.querySelector('parsererror')) return null;
  const serialized = new XMLSerializer().serializeToString(documentNode);
  const compact = serialized.replace(/>\s+</g, '><').trim();
  const tokens = compact.replace(/(>)(<)(\/*)/g, '$1\n$2$3').split('\n');
  let depth = 0;
  return tokens.map((token) => {
    if (/^<\//.test(token)) depth = Math.max(0, depth - 1);
    const line = `${'  '.repeat(depth)}${token}`;
    if (/^<[^!?/][^>]*[^/]?>$/.test(token) && !/^<[^>]+>.*<\/[^>]+>$/.test(token)) depth += 1;
    return line;
  }).join('\n');
}

function jsonProperties(value: unknown): { items: Array<{ path: string; value: unknown; segments: string[] }>; limited: boolean } {
  const items: Array<{ path: string; value: unknown; segments: string[] }> = [];
  const pending: Array<{ value: unknown; segments: string[] }> = [{ value, segments: [] }];
  let visited = 0;
  let limited = false;
  while (pending.length && items.length < 500 && visited < 10000) {
    const current = pending.pop()!;
    visited += 1;
    if (current.value !== null && typeof current.value === 'object') {
      const entries = Object.entries(current.value);
      const allowed = Math.min(entries.length, Math.max(0, 10000 - visited - pending.length));
      if (allowed < entries.length) limited = true;
      for (let index = allowed - 1; index >= 0; index -= 1) {
        const [key, child] = entries[index];
        pending.push({ value: child, segments: [...current.segments, key] });
      }
    } else if (current.segments.length) {
      items.push({ path: current.segments.join('.'), value: current.value, segments: current.segments });
    }
  }
  return { items, limited: limited || pending.length > 0 };
}

function setJsonProperty(body: string, path: string, value: unknown): string | null {
  try {
    const document = JSON.parse(body);
    const keys = path.split('.').filter(Boolean);
    if (keys.length === 0 || keys.some((key) => ['__proto__', 'prototype', 'constructor'].includes(key))) return null;
    let cursor = document;
    for (const key of keys.slice(0, -1)) {
      if (!cursor || typeof cursor !== 'object') return null;
      if (Array.isArray(cursor) && (!/^(0|[1-9]\d*)$/.test(key) || Number(key) >= cursor.length)) return null;
      if (!Object.hasOwn(cursor, key)) cursor[key] = {};
      cursor = cursor[key];
    }
    const last = keys[keys.length - 1];
    if (!cursor || typeof cursor !== 'object') return null;
    if (Array.isArray(cursor) && (!/^(0|[1-9]\d*)$/.test(last) || Number(last) >= cursor.length)) return null;
    cursor[last] = value;
    return JSON.stringify(document, null, 2);
  } catch {
    return null;
  }
}

function xmlProperties(value: string): Array<{ path: string; value: string }> {
  const parsed = new DOMParser().parseFromString(value, 'application/xml');
  if (parsed.querySelector('parsererror')) return [];
  const items: Array<{ path: string; value: string }> = [];
  const visit = (element: Element, path: string) => {
    if (items.length >= 500) return;
    const children = Array.from(element.children);
    if (children.length === 0) {
      items.push({ path, value: element.textContent || '' });
      return;
    }
    children.forEach((child, index) => visit(child, `${path}.${child.tagName}[${index + 1}]`));
  };
  if (parsed.documentElement) visit(parsed.documentElement, parsed.documentElement.tagName);
  return items;
}

function isOperation(value: unknown): value is Operation {
  const item = record(value);
  return typeof item.operationId === 'string'
    && typeof item.httpMethod === 'string'
    && typeof item.pathTemplate === 'string'
    && typeof item.serviceName === 'string';
}

function parseSnapshot(text: string): Snapshot {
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

const defaultApiFields: ApiFieldDefinition[] = [
  { kind: 'operation', key: 'httpMethod', label: 'Method', visible: true },
  { kind: 'operation', key: 'pathTemplate', label: 'Path', visible: true },
  { kind: 'operation', key: 'serviceName', label: 'Service', visible: true },
  { kind: 'operation', key: 'summary', label: 'Summary', visible: true },
  { kind: 'operation', key: 'contractVersion', label: 'Version', visible: true },
];

function fieldLabel(key: string): string {
  return key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function apiFieldsFor(snapshot: Snapshot): ApiFieldDefinition[] {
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

function fieldId(field: ApiFieldDefinition): string {
  return `${field.kind}:${field.key}`;
}

function moveApiField(fields: ApiFieldDefinition[], sourceId: string, targetId: string): ApiFieldDefinition[] {
  const source = fields.findIndex((field) => fieldId(field) === sourceId);
  const target = fields.findIndex((field) => fieldId(field) === targetId);
  if (source < 0 || target < 0 || source === target) return fields;
  const next = [...fields];
  const [field] = next.splice(source, 1);
  next.splice(target, 0, field);
  return next;
}

function apiFieldValue(operation: Operation, field: ApiFieldDefinition): string {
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

function resultError(value: unknown): string | null {
  const result = record(value);
  const problems = arrayOf<unknown>(result.problems).filter((problem): problem is string => typeof problem === 'string');
  if (problems.length) return problems.join(' ');
  if (typeof result.problem === 'string' && result.problem) return result.problem;
  if (result.ok === false) return 'The action could not be completed.';
  return null;
}

function requestResultFailed(value: unknown): boolean {
  const result = record(value);
  return resultError(value) !== null || (typeof result.status === 'number' && result.status >= 400);
}

function operationParameters(operation: Operation): ApiParameter[] {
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

function requestBuilderParameters(operation: Operation, showHeaderParameters: boolean): ApiParameter[] {
  return operationParameters(operation).filter((parameter) =>
    parameter.in === 'path' || parameter.in === 'query' || (showHeaderParameters && parameter.in === 'header'));
}

function libraryItem(operation: Operation): LibraryItem {
  return {
    operationId: operation.operationId,
    serviceName: operation.serviceName,
    contractVersion: operation.contractVersion || '',
    httpMethod: operation.httpMethod,
    pathTemplate: operation.pathTemplate,
    summary: operation.summary || '',
    contextPath: '',
    defaultBody: '',
  };
}

function sameLibraryItem(left: LibraryItem, right: LibraryItem): boolean {
  return left.httpMethod === right.httpMethod
    && left.pathTemplate === right.pathTemplate
    && left.serviceName === right.serviceName
    && left.contractVersion === right.contractVersion;
}

function versionFor(operation: Operation): string {
  const explicit = operation.contractVersion?.trim();
  const fromPath = operation.pathTemplate.match(/\/v(\d+(?:\.\d+)*)/i);
  return explicit || (fromPath ? `v${fromPath[1]}` : '—');
}

function routeUrl(operation: Operation, environment: Environment | undefined, values: Record<string, string>): string {
  let path = operation.pathTemplate;
  for (const [name, value] of Object.entries(values)) {
    const formatted = value.startsWith('{') && value.endsWith('}') ? value : encodeURIComponent(value);
    path = path.replaceAll(`{${name}}`, formatted);
  }
  const base = (environment?.baseUrl || '').replace(/\/+$/, '');
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

function parseCurlCommand(command: string): { name: string; method: string; url: string; auth: 'none' | 'bearer'; token: string; headers: string; body: RequestBodyDefinition } {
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

function bodyMediaTypesForOperation(operation?: Operation | Record<string, unknown> | null): RequestBodyContract {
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

function formatForMediaType(mediaType: string): RequestBodyFormat {
  const value = mediaType.toLowerCase();
  if (value.includes('json')) return 'json';
  if (value.includes('xml')) return 'xml';
  if (value.includes('javascript')) return 'javascript';
  if (value.includes('html')) return 'html';
  if (value.startsWith('text/')) return 'text';
  return 'custom';
}

function mediaTypeForFormat(format: RequestBodyFormat, current = ''): string {
  if (format === 'json') return current.includes('json') ? current : 'application/json';
  if (format === 'xml') return current.includes('xml') ? current : 'application/xml';
  if (format === 'javascript') return 'application/javascript';
  if (format === 'html') return 'text/html; charset=utf-8';
  if (format === 'text') return 'text/plain; charset=utf-8';
  return current;
}

function emptyRequestBody(mode: RequestBodyMode = 'none', mediaType = ''): RequestBodyDefinition {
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

function legacyRequestBody(value: unknown, explicitMediaType = ''): RequestBodyDefinition {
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

function resolveRequestBodyVariables(body: RequestBodyDefinition, resolve: (value: string) => string): RequestBodyDefinition {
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

function customRequestContentType(headers: unknown): string {
  if (typeof headers === 'string') {
    const line = headers.split(/\r?\n/).find((value) => /^\s*content-type\s*:/i.test(value));
    return line ? line.slice(line.indexOf(':') + 1).trim() : '';
  }
  const values = arrayOf<Record<string, unknown>>(headers)
    .filter((header) => header.enabled !== false && String(header.key || '').toLowerCase() === 'content-type')
    .map((header) => String(header.value || '').trim());
  return values[values.length - 1] || '';
}

function requestBodyFromOperation(operation: Operation): RequestBodyDefinition {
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

function requestBodyFromHistory(value: unknown, fallback: RequestBodyDefinition): RequestBodyDefinition {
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

function effectiveBodyMediaType(body: RequestBodyDefinition): string {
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

function mediaTypeBase(value: string): string {
  return value.split(';', 1)[0].trim().toLowerCase();
}

function requestBodyText(body: RequestBodyDefinition): string {
  if (body.mode === 'raw') return body.value;
  if (body.mode === 'form-urlencoded') return body.fields.filter((field) => field.enabled && field.key)
    .map((field) => `${field.key}=${field.value}`).join('&');
  if (body.mode === 'graphql') return graphqlBodyValue(body);
  return '';
}

function graphqlBodyValue(body: RequestBodyDefinition): string {
  let variables: unknown = {};
  try { variables = JSON.parse(body.variables || '{}'); } catch { variables = {}; }
  return JSON.stringify({ query: body.query, variables });
}

function schemaExample(schemaValue: unknown): unknown {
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

function parseCustomRequestHeaders(value: string): Array<{ key: string; value: string; enabled: boolean }> {
  return value.split(/\r?\n/).flatMap((line) => {
    const separator = line.indexOf(':');
    if (separator <= 0) return [];
    const key = line.slice(0, separator).trim();
    return key ? [{ key, value: line.slice(separator + 1).trim(), enabled: true }] : [];
  });
}

function customRequestHeaderText(headers: unknown): string {
  return arrayOf<Record<string, unknown>>(headers)
    .filter((header) => header.enabled !== false && typeof header.key === 'string')
    .map((header) => `${header.key}: ${String(header.value || '')}`)
    .join('\n');
}

function Button({
  children,
  variant = 'secondary',
  className = '',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'quiet' | 'danger' }) {
  return <button className={`button button-${variant} ${className}`} {...props}>{children}</button>;
}

function MethodBadge({ method }: { method: string }) {
  return <span className={`method method-${method.toLowerCase()}`}>{method}</span>;
}

function OperationStatusBadges({ operation }: { operation: Operation }) {
  const definition = record(operation.definition);
  const detail = record(definition.operation);
  const hidden = operation.visibility === 'HIDDEN' || operation.visibility === 'INTERNAL'
    || operation.hidden === true || operation.internal === true
    || detail.hidden === true || detail.internal === true
    || detail['x-hidden'] === true || detail['x-internal'] === true;
  const deprecated = operation.lifecycleStatus === 'DEPRECATED'
    || operation.deprecated === true || detail.deprecated === true;
  if (!hidden && !deprecated) return null;

  return (
    <span className="operation-status-badges" aria-label="API status">
      {hidden && (
        <span className="operation-status operation-status-hidden" title="Hidden API">
          <span aria-hidden="true">◌</span>
          HIDDEN
        </span>
      )}
      {deprecated && (
        <span className="operation-status operation-status-deprecated" title="Deprecated API">
          <span aria-hidden="true">!</span>
          DEPRECATED
        </span>
      )}
    </span>
  );
}

function Dialog({
  title,
  detail,
  children,
  onClose,
  className = '',
}: {
  title: string;
  detail?: string;
  children: ReactNode;
  onClose: () => void;
  className?: string;
}) {
  const dialogRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const first = dialogRef.current?.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])');
    first?.focus();
  }, []);
  return (
    <div className="dialog-scrim" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section
        ref={dialogRef}
        className={`dialog ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onClose();
          } else if (event.key === 'Tab') {
            const items = dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
            if (!items?.length) return;
            const firstItem = items[0];
            const lastItem = items[items.length - 1];
            if (event.shiftKey && document.activeElement === firstItem) {
              event.preventDefault();
              lastItem.focus();
            } else if (!event.shiftKey && document.activeElement === lastItem) {
              event.preventDefault();
              firstItem.focus();
            }
          }
        }}
      >
        <header className="dialog-header">
          <div>
            <h2 id="dialog-title">{title}</h2>
            {detail && <p>{detail}</p>}
          </div>
          <button className="icon-button no-drag" type="button" onClick={onClose} aria-label="Close dialog">×</button>
        </header>
        {children}
      </section>
    </div>
  );
}

function TokenTypeDialog({
  initial, onSave, onClose,
}: {
  initial: TokenType;
  onSave: (config: TokenCurlConfig & { name: string; tokenField: string }) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<TokenCurlConfig & { name: string; tokenField: string }>({
    name: initial.name,
    url: initial.url || '',
    method: initial.method || 'POST',
    headers: initial.headers || '',
    body: initial.body || '',
    contentType: initial.contentType || 'json',
    auth: initial.auth || 'none',
    basic: initial.basic || '',
    tokenField: initial.tokenField || 'access_token',
  });
  const [curl, setCurl] = useState('');
  const [copiedCurl, setCopiedCurl] = useState('');
  const [message, setMessage] = useState('');
  const [messageError, setMessageError] = useState(false);
  const [convertLegacy, setConvertLegacy] = useState(false);
  const [busy, setBusy] = useState(false);
  const endpointValid = useMemo(() => {
    try {
      const url = new URL(draft.url.trim());
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
    } catch {
      return false;
    }
  }, [draft.url]);
  const bodyValid = useMemo(() => {
    if (draft.contentType === 'form' || !draft.body.trim()) return true;
    try {
      JSON.parse(draft.body);
      return true;
    } catch {
      return false;
    }
  }, [draft.body, draft.contentType]);
  const basicValid = draft.auth !== 'basic' || /^Basic [A-Za-z0-9+/]+=*$/.test(draft.basic.trim());
  const requestReady = Boolean(
    draft.name.trim()
    && endpointValid
    && /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(draft.tokenField.trim())
    && bodyValid
    && basicValid
  );
  const canTest = requestReady && draft.auth !== 'bearer';
  const update = (patch: Partial<typeof draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setCopiedCurl('');
    setMessage('');
  };
  const importCurl = () => {
    try {
      const { droppedBearer, securityWarning, ...parsed } = parseTokenCurl(curl);
      update(parsed);
      setMessageError(false);
      const notes = [];
      if (droppedBearer) notes.push('The Bearer value was not saved; the selected environment’s access token will be used.');
      if (securityWarning) notes.push('The source command disables TLS certificate verification. Recheck the endpoint before testing it.');
      setMessage(`Imported. ${notes.length ? notes.join(' ') : 'Review the request before saving or testing.'}`);
    } catch (error) {
      setMessageError(true);
      setMessage(errorMessage(error));
    }
  };
  const copyCurl = async () => {
    const command = tokenCurl(draft);
    setCopiedCurl(command);
    try {
      await navigator.clipboard.writeText(command);
      setMessageError(false);
      setMessage('Curl copied. It may contain credentials or other sensitive values; keep it private.');
    } catch {
      setMessageError(true);
      setMessage('Could not copy automatically. Select and copy the command below.');
    }
  };
  const testRequest = async () => {
    if (!canTest) return;
    setBusy(true);
    setMessage('');
    try {
      const result = record(await window.desktop.fetchToken({
        ...draft,
        preview: true,
        confirmWrite: true,
        confirmInsecure: draft.url?.startsWith('http:')
          && ['bearer', 'basic'].includes(draft.auth || 'none')
          && window.confirm('This token request sends authentication over unencrypted HTTP. Continue only if you trust this exact address.'),
        acceptIncomplete: false,
        validateConfig: true,
      }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      if (result.ok !== true || typeof result.token !== 'string') throw new Error('The token response did not contain an access token.');
      setMessageError(false);
      setMessage(`Token found (${result.token.length} characters, HTTP ${String(result.status)}). The token was not shown or saved.`);
    } catch (error) {
      setMessageError(true);
      setMessage(`Test failed: ${errorMessage(error)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={initial.id ? 'Edit token type' : 'Add token type'} detail="Configure a reusable token request, or start with an existing curl command." onClose={onClose} className="wide-dialog token-type-dialog">
        <form className="dialog-form token-type-form" onSubmit={(event) => { event.preventDefault(); if (requestReady && (initial.mode !== 'api' || convertLegacy)) void onSave(draft); }}>
          <fieldset className="token-editor-fields" disabled={busy}>
            {initial.mode === 'api' && <label className="check-row"><input type="checkbox" checked={convertLegacy} onChange={(event) => setConvertLegacy(event.target.checked)} /><span><strong>Convert this catalog-based token type to a token endpoint</strong><small>Saving replaces its catalog API configuration with the request below.</small></span></label>}
            <section className="token-form-section">
              <div className="token-section-heading"><span className="token-section-step">1</span><div><h3>Request details</h3><p>Name the token type and provide the exact endpoint used to request a token.</p></div></div>
              <Field label="Token type name" required><input required autoFocus value={draft.name} onChange={(event) => update({ name: event.target.value })} placeholder="Support token" /></Field>
              <div className="form-grid token-request-grid">
                <Field label="Method" required><select value={draft.method} onChange={(event) => update({ method: event.target.value })}>{methods.filter((method) => !['HEAD', 'OPTIONS'].includes(method)).map((method) => <option key={method}>{method}</option>)}</select></Field>
                <Field label="Token endpoint" required hint={draft.url.trim() && !endpointValid ? 'Enter a valid HTTP(S) endpoint without credentials in the address.' : undefined}><input required value={draft.url} onChange={(event) => update({ url: event.target.value })} placeholder="https://auth.example.com/oauth/token" /></Field>
              </div>
              <div className="form-grid">
                <Field label="Content type"><select value={draft.contentType} onChange={(event) => update({ contentType: event.target.value === 'form' ? 'form' : 'json' })}><option value="json">JSON</option><option value="form">Form</option></select></Field>
                <Field label="Access token field" required><input required value={draft.tokenField} onChange={(event) => update({ tokenField: event.target.value })} placeholder="access_token" /></Field>
              </div>
            </section>
            <section className="token-form-section token-auth-section">
              <div className="token-section-heading"><span className="token-section-step">2</span><div><h3>Request data</h3><p>Add the headers, body, and authentication expected by your token provider.</p></div></div>
              <Field label="Import from curl" hint="Paste a command to fill the request. It is parsed locally and never executed.">
                <textarea className="code-editor" rows={3} value={curl} onChange={(event) => setCurl(event.target.value)} placeholder="curl -X POST 'https://auth.example.com/token' -u 'client:secret' -d 'grant_type=client_credentials'" />
              </Field>
              <div className="token-import-action"><Button type="button" disabled={!curl.trim()} onClick={importCurl}>Fill from curl</Button></div>
              <Field label="Request headers"><textarea className="code-editor" rows={3} value={draft.headers} onChange={(event) => update({ headers: event.target.value })} placeholder="Accept: application/json" /></Field>
              <Field label="Request body" hint={draft.contentType === 'json' && !bodyValid ? 'Enter a valid JSON body.' : 'Credentials and request data are stored locally with this token type.'}><textarea className="code-editor" rows={5} value={draft.body} onChange={(event) => update({ body: event.target.value })} placeholder='{"client":"reqzen"}' /></Field>
              <Field label="Authentication"><select value={draft.auth} onChange={(event) => update({ auth: event.target.value === 'basic' ? 'basic' : event.target.value === 'bearer' ? 'bearer' : 'none' })}><option value="none">None</option><option value="bearer">Bearer token from selected environment</option><option value="basic">Basic authentication</option></select></Field>
              {draft.auth === 'basic' && <Field label="Basic credential" required hint={draft.basic.trim() && !basicValid ? 'Use the format Basic followed by the base64-encoded client ID and secret.' : 'Authorization value in the form Basic followed by the base64-encoded credentials.'}><input required type="password" autoComplete="off" value={draft.basic} onChange={(event) => update({ basic: event.target.value })} placeholder="Basic …" /></Field>}
            </section>
            <section className="token-form-section token-test-section">
              <div className="token-section-heading"><span className="token-section-step">3</span><div><h3>Test token request</h3><p>Send this exact endpoint once without saving its token value, or copy a reusable curl command.</p></div></div>
              <div className="token-editor-actions">
                <Button variant="primary" type="button" disabled={!canTest || busy} onClick={() => { void testRequest(); }}>{busy ? 'Testing…' : 'Test token request'}</Button>
                <Button type="button" disabled={!requestReady} onClick={() => { void copyCurl(); }}>Copy curl</Button>
              </div>
              {draft.auth === 'bearer' && <p className="token-test-hint">Bearer-token testing is available after saving, because the value comes from the environment selected when the request runs.</p>}
              {copiedCurl && <Field label="Curl command" hint="This command may contain secrets."><textarea className="code-editor" readOnly rows={4} value={copiedCurl} onFocus={(event) => event.currentTarget.select()} /></Field>}
            </section>
          </fieldset>
          {message && <p role="status" className={messageError ? 'field-error' : 'token-test-success'}>{message}</p>}
          <div className="dialog-actions token-dialog-actions"><span>{requestReady ? 'All required details are complete.' : 'Complete the required fields to continue.'}</span><Button type="button" onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" disabled={busy || !requestReady || (initial.mode === 'api' && !convertLegacy)}>Save token type</Button></div>
        </form>
    </Dialog>
  );
}

function ShareSnapshotDialog({ services, environments, tokenTypes, variables, defaultEnvironmentId, onExport, onClose }: {
  services: Service[];
  environments: Environment[];
  tokenTypes: TokenType[];
  variables: Variable[];
  defaultEnvironmentId: string;
  onExport: (selection: Record<string, unknown>) => Promise<boolean>;
  onClose: () => void;
}) {
  const [serviceIds, setServiceIds] = useState(services.map((item) => item.serviceId));
  const [environmentIds, setEnvironmentIds] = useState<string[]>([]);
  const [typeIds, setTypeIds] = useState<string[]>([]);
  const [variableIds, setVariableIds] = useState<string[]>([]);
  const [includeVariableValues, setIncludeVariableValues] = useState(false);
  const [includeTokenSecrets, setIncludeTokenSecrets] = useState(false);
  const [busy, setBusy] = useState(false);
  const toggle = (id: string, values: string[], set: (ids: string[]) => void) =>
    set(values.includes(id) ? values.filter((value) => value !== id) : [...values, id]);
  const group = (title: string, items: Array<{ id: string; label: string }>, selected: string[], set: (ids: string[]) => void, disabled = false) => (
    <fieldset className="share-group" disabled={disabled}>
      <legend>{title}</legend>
      {items.length > 0 ? <>
        <div className="share-select-actions"><button type="button" className="text-button" onClick={() => set(items.map((item) => item.id))}>Select all</button><button type="button" className="text-button" onClick={() => set([])}>Clear</button></div>
        <div className="share-items">{items.map((item) => <label key={item.id}><input type="checkbox" checked={selected.includes(item.id)} onChange={() => toggle(item.id, selected, set)} /> {item.label}</label>)}</div>
      </> : <small>None available.</small>}
    </fieldset>
  );
  return (
    <Dialog title="Export snapshot" detail="Choose what to share. Nothing is sent to another service by Reqzen." onClose={onClose} className="wide-dialog">
      <form className="dialog-form" onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        void onExport({ share: true, format: 'json', services: serviceIds, environments: environmentIds, tokenTypes: typeIds, variables: variableIds, defaultEnvironmentId, includeVariableValues, includeTokenSecrets })
          .then((ok) => { if (ok) onClose(); })
          .finally(() => setBusy(false));
      }}>
        {group('Services and APIs', services.map((item) => ({ id: item.serviceId, label: item.name })), serviceIds, setServiceIds)}
        {group('Environments', environments.map((item) => ({ id: item.environmentId || item.id || '', label: `${item.name}${item.production ? ' · Production' : ''}` })).filter((item) => item.id), environmentIds, setEnvironmentIds)}
        {group('Token types', tokenTypes.map((item) => ({ id: item.id, label: item.name })), typeIds, setTypeIds)}
        {tokenTypes.some((item) => typeIds.includes(item.id) && item.mode === 'api') && <p className="privacy-note">API-based token types can be shared, but must be reconfigured as token requests to generate tokens in this workspace.</p>}
        <label className="check-row"><input type="checkbox" checked={includeTokenSecrets} onChange={(event) => setIncludeTokenSecrets(event.target.checked)} /><span><strong>Include token request credentials and data</strong><small>Includes Basic credentials, URL credentials and query, headers and request bodies. Without this, those parts are removed and recipients may need to reconfigure the request.</small></span></label>
        <label className="check-row"><input type="checkbox" checked={includeVariableValues} onChange={(event) => { setIncludeVariableValues(event.target.checked); if (!event.target.checked) setVariableIds([]); }} /><span><strong>Include variable values</strong><small>Variable values may contain secrets. Environment-specific values are exported only for selected environments.</small></span></label>
        {group('Variables', variables.map((item) => ({ id: item.id, label: item.name })), variableIds, setVariableIds, !includeVariableValues)}
        <p className="privacy-note">Snapshots may contain sensitive API details and environment addresses. Review the file before sharing. Session access tokens are never included.</p>
        <div className="dialog-actions"><Button type="button" onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" type="submit" disabled={busy || serviceIds.length === 0}>{busy ? 'Exporting…' : 'Export snapshot'}</Button></div>
      </form>
    </Dialog>
  );
}

function CustomFieldDialog({ initial, onSave, onClose }: {
  initial: ApiFieldDefinition[];
  onSave: (definitions: CustomFieldDefinition[], fields: ApiFieldDefinition[]) => Promise<boolean>;
  onClose: () => void;
}) {
  const [fields, setFields] = useState(initial);
  const [key, setKey] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draggedField, setDraggedField] = useState('');
  const add = () => {
    const name = key.trim();
    const title = label.trim();
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(name) || Object.prototype.hasOwnProperty.call(Object.prototype, name) || !title || title.length > 60) {
      setError('Use a key starting with a letter (letters, digits, _ or -, up to 40 characters) and a label up to 60 characters.');
      return;
    }
    if (fields.some((field) => field.key.toLowerCase() === name.toLowerCase())) {
      setError('That field key already exists.');
      return;
    }
    setFields([...fields, { kind: 'custom', key: name, label: title, visible: true }]);
    setKey('');
    setLabel('');
    setError('');
  };
  return (
    <Dialog title="Configure API fields" detail="Rename, show, hide, or drag every catalog field to arrange the column order." onClose={onClose} className="wide-dialog">
      <div className="custom-fields-list">{fields.map((field, index) => (
        <div
          className={`custom-field-row ${draggedField === fieldId(field) ? 'dragging' : ''}`}
          key={fieldId(field)}
          draggable
          onDragStart={(event) => {
            const id = fieldId(field);
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', id);
            setDraggedField(id);
          }}
          onDragEnd={() => setDraggedField('')}
          onDragOver={(event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
          }}
          onDrop={(event) => {
            event.preventDefault();
            const source = event.dataTransfer.getData('text/plain') || draggedField;
            setFields((current) => moveApiField(current, source, fieldId(field)));
            setDraggedField('');
          }}
        >
          <span className="field-drag-handle" aria-hidden="true" title="Drag to reorder">↕</span>
          <div><label>Label <input aria-label={`Label for ${field.key}`} maxLength={60} value={field.label} onChange={(event) => setFields(fields.map((entry, i) => i === index ? { ...entry, label: event.target.value } : entry))} /></label><small>{field.kind === 'custom' ? 'Custom' : 'Snapshot property'} · {field.key}</small></div>
          <label><input type="checkbox" checked={field.visible} onChange={(event) => setFields(fields.map((entry, i) => i === index ? { ...entry, visible: event.target.checked } : entry))} /> Show column</label>
          <div className="field-order-actions">
            <button type="button" aria-label={`Move ${field.label} earlier`} title="Move earlier" disabled={index === 0} onClick={() => setFields(moveApiField(fields, fieldId(field), fieldId(fields[index - 1])))}>←</button>
            <button type="button" aria-label={`Move ${field.label} later`} title="Move later" disabled={index === fields.length - 1} onClick={() => setFields(moveApiField(fields, fieldId(field), fieldId(fields[index + 1])))}>→</button>
          </div>
          {field.kind === 'custom' && <Button type="button" onClick={() => setFields(fields.filter((entry) => !(entry.kind === field.kind && entry.key === field.key)))}>Remove</Button>}
        </div>
      ))}</div>
      <p className="privacy-note">Snapshot properties can be hidden but not deleted. Removing a custom field also removes its values from every API. The configuration is included in exported snapshots.</p>
      <div className="form-grid">
        <Field label="Field key"><input value={key} onChange={(event) => setKey(event.target.value)} placeholder="owner" /></Field>
        <Field label="Field label"><input value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Team owner" /></Field>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      <Button type="button" disabled={fields.filter((field) => field.kind === 'custom').length >= 12} onClick={add}>Add custom field</Button>
      <div className="dialog-actions"><Button type="button" onClick={onClose} disabled={busy}>Cancel</Button><Button type="button" variant="primary" disabled={busy} onClick={() => {
        setBusy(true);
        const definitions = fields.filter((field) => field.kind === 'custom').map((field) => ({
          key: field.key, label: field.label, visible: field.visible,
        }));
        const normalizedFields = fields.map((field) => ({ ...field, label: field.label.trim() }));
        void onSave(definitions, normalizedFields).then((ok) => { if (ok) onClose(); }).finally(() => setBusy(false));
      }}>Save fields</Button></div>
    </Dialog>
  );
}

function OperationCustomFields({ operation, definitions, onSave }: {
  operation: Operation;
  definitions: CustomFieldDefinition[];
  onSave: (values: Record<string, string>) => Promise<boolean>;
}) {
  const [values, setValues] = useState<Record<string, string>>(operation.customFields || {});
  const [busy, setBusy] = useState(false);
  if (!definitions.length) return null;
  return <details className="token-generator custom-api-fields">
    <summary><span><strong>Custom API fields</strong><small>Optional metadata saved with this snapshot. Do not enter secrets.</small></span><span aria-hidden="true">⌄</span></summary>
    <div className="custom-api-fields-body">
      {definitions.map((field) => <Field key={field.key} label={field.label}><input maxLength={1000} value={values[field.key] || ''} onChange={(event) => setValues({ ...values, [field.key]: event.target.value })} /></Field>)}
      <Button type="button" disabled={busy} onClick={() => { setBusy(true); void onSave(values).finally(() => setBusy(false)); }}>{busy ? 'Saving…' : 'Save API fields'}</Button>
    </div>
  </details>;
}

function useDismissDetailsMenus() {
  useEffect(() => {
    const closeOutside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node)) return;
      document.querySelectorAll<HTMLDetailsElement>('.request-action-menu[open], .library-item-actions[open]')
        .forEach((menu) => {
          if (!menu.contains(target)) menu.open = false;
        });
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      const menus = document.querySelectorAll<HTMLDetailsElement>('.request-action-menu[open], .library-item-actions[open]');
      if (!menus.length) return;
      const firstSummary = menus[0].querySelector('summary');
      menus.forEach((menu) => { menu.open = false; });
      firstSummary?.focus();
      event.stopPropagation();
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, []);
}

function App() {
  const desktop = window.desktop;
  useDismissDetailsMenus();
  const platform: Platform = desktop.platform;
  const [view, setView] = useState<View>('home');
  const [settingsSection, setSettingsSection] = useState<SettingsSection>('appearance');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [workspaceSnapshots, setWorkspaceSnapshots] = useState<WorkspaceSnapshot[]>([]);
  const [activeSnapshotId, setActiveSnapshotId] = useState('');
  const [snapshotName, setSnapshotName] = useState('');
  const [preferences, setPreferences] = useState<Preferences>(defaultPreferences);
  const [library, setLibrary] = useState<Library>({ favourites: [], collections: [], hiddenApis: [] });
  const [recentApis, setRecentApis] = useState<RecentApi[]>([]);
  const [libraryTab, setLibraryTab] = useState<LibraryTab>('collections');
  const [variables, setVariables] = useState<Variable[]>([]);
  const [customRequests, setCustomRequests] = useState<Array<Record<string, unknown>>>([]);
  const [environments, setEnvironments] = useState<Environment[]>([]);
  const [confirmations, setConfirmations] = useState<Array<Record<string, unknown>>>([]);
  const [selectedOperation, setSelectedOperation] = useState<Operation | null>(null);
  const [activeEnvironmentId, setActiveEnvironmentId] = useState('');
  const [search, setSearch] = useState('');
  const [aiSearchIds, setAiSearchIds] = useState<string[]>([]);
  const [aiSearchBusy, setAiSearchBusy] = useState(false);
  const [aiSearchMessage, setAiSearchMessage] = useState('');
  const [aiAvailable, setAiAvailable] = useState(false);
  const [selectedService, setSelectedService] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);
  const [noticeClosing, setNoticeClosing] = useState(false);
  const [noticePaused, setNoticePaused] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [activeCommand, setActiveCommand] = useState(0);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [findMatch, setFindMatch] = useState({ active: 0, total: 0 });
  const findTimerRef = useRef<number | null>(null);
  const [localProjects, setLocalProjects] = useState<Project[] | null>(null);
  const [githubProjectState, setGithubProjectState] = useState<{
    repo: string;
    path: string;
    token: string;
    branch: string;
    mode: 'clone' | 'api';
    keepClone: boolean;
    generateDocs: boolean;
    projects: Project[];
  } | null>(null);
  const [environmentEditor, setEnvironmentEditor] = useState<Environment | null>(null);
  const [variableEditor, setVariableEditor] = useState<Variable | null>(null);
  const [confirmationPrompt, setConfirmationPrompt] = useState<{
    operation: Operation;
    url: string;
    headers: Record<string, string>;
    body: RequestBodyDefinition;
    environmentId: string;
    environmentName: string;
    insecure: boolean;
    token: string;
    useAccessToken: boolean;
    acceptIncomplete: boolean;
    required: boolean;
    executionDraft: RequestExecutionDraft;
  } | null>(null);
  const [confirmText, setConfirmText] = useState('');
  const [tokensByEnvironment, setTokensByEnvironment] = useState<Record<string, string>>({});
  const [globalTokenTypeId, setGlobalTokenTypeId] = useState('');
  const [globalTokenBusy, setGlobalTokenBusy] = useState(false);
  const [globalTokenStatus, setGlobalTokenStatus] = useState('');
  const [requestEnvironmentId, setRequestEnvironmentId] = useState('');
  const [requestToken, setRequestToken] = useState('');
  const [requestUseAccessToken, setRequestUseAccessToken] = useState(defaultPreferences.useAccessTokenByDefault);
  const [response, setResponse] = useState<Record<string, unknown> | null>(null);
  const responsesByRequest = useRef(new Map<string, Record<string, unknown>>());
  const currentRequestKey = useRef('');
  currentRequestKey.current = selectedOperation ? JSON.stringify([activeSnapshotId, selectedOperation.operationId]) : '';
  const [requestDocument, setRequestDocument] = useState('');
  const [requestValues, setRequestValues] = useState<Record<string, string>>({});
  const [requestPlanningBusy, setRequestPlanningBusy] = useState(false);
  const [requestHeaders, setRequestHeaders] = useState('');
  const [requestBody, setRequestBody] = useState<RequestBodyDefinition>(emptyRequestBody());
  const [acceptIncomplete, setAcceptIncomplete] = useState(false);
  const [collectionEditor, setCollectionEditor] = useState<string | null>(null);
  const [customRequestEditor, setCustomRequestEditor] = useState(false);
  const [customRequestId, setCustomRequestId] = useState('');
  const [customRequestMode, setCustomRequestMode] = useState<'form' | 'curl'>('form');
  const [curlCommand, setCurlCommand] = useState('');
  const [customRequestDraft, setCustomRequestDraft] = useState({
    name: '',
    method: 'GET',
    url: '',
    auth: 'none',
    body: emptyRequestBody(),
  });
  const [customRequestHeaders, setCustomRequestHeaders] = useState('');
  const [customRequestEnvironmentId, setCustomRequestEnvironmentId] = useState('');
  const [customRequestToken, setCustomRequestToken] = useState('');
  const [customRequestTokenTypeId, setCustomRequestTokenTypeId] = useState('');
  const [customRequestTokenBusy, setCustomRequestTokenBusy] = useState(false);
  const [customRequestTokenStatus, setCustomRequestTokenStatus] = useState('');
  const [customRequestTestBusy, setCustomRequestTestBusy] = useState(false);
  const [customRequestTestResult, setCustomRequestTestResult] = useState<Record<string, unknown> | null>(null);
  const [customRequestConfirmation, setCustomRequestConfirmation] = useState('');
  const [customRequestConfirmationRequired, setCustomRequestConfirmationRequired] = useState(false);
  const [localProjectSelection, setLocalProjectSelection] = useState<string[]>([]);
  const [docsSettings, setDocsSettings] = useState<Record<string, unknown>>({});
  const [tokenTypes, setTokenTypes] = useState<TokenType[]>([]);
  const [tokenEditor, setTokenEditor] = useState<TokenType | null>(null);
  const [shareSnapshotOpen, setShareSnapshotOpen] = useState(false);
  const [snapshotMergeOpen, setSnapshotMergeOpen] = useState(false);
  const [customFieldEditorOpen, setCustomFieldEditorOpen] = useState(false);
  const [scanRulesText, setScanRulesText] = useState('');
  const [aiStatus, setAiStatus] = useState('');
  const [aiKey, setAiKey] = useState('');
  const [docJob, setDocJob] = useState<Record<string, unknown>>({ state: 'idle' });
  const [docProgressVisible, setDocProgressVisible] = useState(false);
  const [keptClones, setKeptClones] = useState<string[]>([]);
  const [scanRefresh, setScanRefresh] = useState(false);
  const [documentationMode, setDocumentationMode] = useState<'automatic' | 'manual'>('automatic');
  const [closeRequest, setCloseRequest] = useState(false);
  const [snapshotRemoveId, setSnapshotRemoveId] = useState<string | null>(null);
  const [accessTokenOpen, setAccessTokenOpen] = useState(true);
  const [workspaceCollapsed, setWorkspaceCollapsed] = useState(false);
  const [workspaceSide, setWorkspaceSide] = useState<'left' | 'right'>('left');
  const [workspaceWidth, setWorkspaceWidth] = useState(232);
  const searchRef = useRef<HTMLInputElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const commandRef = useRef<HTMLInputElement>(null);
  const requestSendRef = useRef<(() => void) | null>(null);
  const findSelectionRef = useRef({ start: 0, end: 0 });
  const requestPlanningSequence = useRef(0);
  const requestRestoreSequence = useRef(0);
  const overflowRef = useRef<HTMLDivElement>(null);
  const aiSearchSequence = useRef(0);
  const latestSearch = useRef(search);
  const latestSnapshot = useRef(snapshot);
  latestSearch.current = search;
  latestSnapshot.current = snapshot;

  const notify = useCallback((message: string, severity: Severity = 'info') => {
    setNoticePaused(false);
    setNoticeClosing(false);
    setNotice({ message, severity });
  }, []);

  const dismissNotice = useCallback(() => {
    setNoticeClosing(true);
    window.setTimeout(() => {
      setNotice(null);
      setNoticeClosing(false);
    }, 420);
  }, []);

  useEffect(() => {
    if (!notice || noticePaused || noticeClosing) return;
    const duration = Math.max(notice.severity === 'error' ? 12000 : 6000, Math.min(30000, notice.message.length * 80));
    const timer = window.setTimeout(dismissNotice, duration);
    return () => window.clearTimeout(timer);
  }, [dismissNotice, notice, noticeClosing, noticePaused]);

  useEffect(() => {
    if (!docProgressVisible || docJob.state === 'running') return;
    const timer = window.setTimeout(() => setDocProgressVisible(false), docJob.state === 'failed' ? 12000 : 6000);
    return () => window.clearTimeout(timer);
  }, [docProgressVisible, docJob.state]);

  useEffect(() => {
    if (!globalTokenStatus || globalTokenBusy) return;
    const timer = window.setTimeout(() => setGlobalTokenStatus(''), 12000);
    return () => window.clearTimeout(timer);
  }, [globalTokenStatus, globalTokenBusy]);

  const applySnapshot = useCallback((text: string, name: string, id = '', navigate = true) => {
    const parsed = parseSnapshot(text);
    setSnapshot(parsed);
    setSnapshotName(name);
    setActiveSnapshotId(id);
    setSelectedService(parsed.services[0]?.serviceId || '');
    setSelectedOperation(null);
    setAiSearchIds([]);
    if (navigate) setView('catalog');
  }, []);

  const refreshWorkspaceSnapshots = useCallback(async () => {
    const data = record(await desktop.listSnapshots());
    setWorkspaceSnapshots(arrayOf<WorkspaceSnapshot>(data.snapshots));
    setActiveSnapshotId(String(data.activeId || ''));
  }, [desktop]);

  const refreshRecentApis = useCallback(async () => {
    const result = record(await desktop.listRecentApis({ limit: 100 }));
    setRecentApis(arrayOf<RecentApi>(result.entries));
  }, [desktop]);

  const refreshSettingsData = useCallback(async () => {
    const [envResult, variableResult, confirmationResult, libraryResult, requestResult, tokenResult, scanResult] = await Promise.all([
      desktop.listEnvironments(),
      desktop.listVariables(),
      desktop.listConfirmations(),
      desktop.getLibrary(),
      desktop.listCustomRequests(),
      desktop.listTokenTypes(),
      desktop.getScanRules(),
    ]);
    const envData = record(envResult);
    const yours = arrayOf<Environment>(envData.yours).map((environment) => ({
      ...environment,
      environmentId: environment.environmentId || environment.id,
      yours: true,
    }));
    const overrides = record(envData.overrides);
    const hidden = new Set(arrayOf<string>(envData.hidden));
    const builtIns = (snapshot?.environments || [])
      .filter((environment) => environment.environmentId && !hidden.has(environment.environmentId))
      .map((environment) => {
        const override = record(overrides[environment.environmentId || '']);
        return {
          ...environment,
          ...(typeof override.baseUrl === 'string' ? { baseUrl: override.baseUrl, overridden: true } : {}),
          yours: false,
        };
      });
    const order = arrayOf<string>(envData.order);
    const positions = new Map(order.map((id, index) => [id, index]));
    const nextEnvironments = [...builtIns, ...yours].sort((left, right) =>
      (positions.get(left.id || left.environmentId || '') ?? Number.MAX_SAFE_INTEGER)
      - (positions.get(right.id || right.environmentId || '') ?? Number.MAX_SAFE_INTEGER));
    setEnvironments(nextEnvironments);
    if (!activeEnvironmentId || !nextEnvironments.some((environment) =>
      (environment.id || environment.environmentId) === activeEnvironmentId)) {
      setActiveEnvironmentId(nextEnvironments.find((environment) => environment.enabled !== false)?.id
        || nextEnvironments.find((environment) => environment.enabled !== false)?.environmentId
        || '');
    }
    setVariables(arrayOf<Variable>(record(variableResult).variables));
    setConfirmations(arrayOf<Record<string, unknown>>(record(confirmationResult).environments));
    const libraryData = record(record(libraryResult).library);
    setLibrary({
      favourites: arrayOf<LibraryItem>(libraryData.favourites),
      collections: arrayOf<Library['collections'][number]>(libraryData.collections),
      hiddenApis: arrayOf<LibraryItem>(libraryData.hiddenApis),
    });
    setCustomRequests(arrayOf<Record<string, unknown>>(record(requestResult).requests));
    setTokenTypes(arrayOf<TokenType>(record(tokenResult).types));
    const rules = record(record(scanResult).rules);
    setScanRulesText((current) => current || JSON.stringify(rules, null, 2));
  }, [activeEnvironmentId, desktop, snapshot]);

  useEffect(() => {
    document.documentElement.dataset.platform = platform;
    document.documentElement.dataset.palette = preferences.palette;
    document.documentElement.dataset.theme = preferences.mode;
  }, [platform, preferences]);

  useEffect(() => {
    refreshRecentApis().catch(() => setRecentApis([]));
  }, [refreshRecentApis, response]);

  useEffect(() => {
    let active = true;
    Promise.all([desktop.getPreferences(), desktop.lastSnapshot(), desktop.getDocs(), desktop.modelStatus()])
      .then(async ([preferenceResult, lastSnapshot, docsResult, modelResult]) => {
        const workspaceResult = await desktop.listSnapshots();
        if (!active) return;
        const saved = record(record(preferenceResult).preferences);
        const mode = ['system', 'light', 'dark'].includes(String(saved.mode))
          ? saved.mode as Preferences['mode']
          : defaultPreferences.mode;
        const palette = ['blue', 'teal', 'violet', 'amber', 'graphite'].includes(String(saved.palette))
          ? saved.palette as Preferences['palette']
          : defaultPreferences.palette;
        const columnWidths = Array.isArray(saved.columnWidths)
          && saved.columnWidths.length === 5
          && saved.columnWidths.every((width) => typeof width === 'number' && Number.isInteger(width) && width >= 60 && width <= 1200)
          ? saved.columnWidths as number[]
          : null;
        const textScale = typeof saved.textScale === 'number' && Number.isInteger(saved.textScale) && saved.textScale >= 80 && saved.textScale <= 150 && saved.textScale % 10 === 0 ? saved.textScale : 100;
        const savedShortcuts = record(saved.shortcuts);
        const savedSearch = record(saved.apiSearch);
        const savedHistory = record(saved.requestHistory);
        const savedSidebar = record(saved.sidebar);
        const shortcuts = Object.fromEntries(Object.entries(defaultPreferences.shortcuts).map(([action, fallback]) =>
          [action, typeof savedShortcuts[action] === 'string' ? String(savedShortcuts[action]) : fallback])) as Record<ShortcutAction, string>;
        const savedSettingsOrder = arrayOf<string>(saved.settingsOrder);
        const settingsOrder = savedSettingsOrder.length === defaultSettingsOrder.length
          && new Set(savedSettingsOrder).size === defaultSettingsOrder.length
          && savedSettingsOrder.every((id) => defaultSettingsOrder.includes(id as SettingsSection))
          ? savedSettingsOrder as SettingsSection[]
          : [...defaultSettingsOrder];
        setPreferences({
          mode,
          palette,
          wrapText: saved.wrapText === true,
          columnWidths,
          textScale,
          shortcuts,
          acceptAllIncompleteContracts: saved.acceptAllIncompleteContracts === true,
          acceptedIncompleteServices: arrayOf<string>(saved.acceptedIncompleteServices),
          showHeaderParameters: saved.showHeaderParameters === true,
          useAccessTokenByDefault: typeof saved.useAccessTokenByDefault === 'boolean'
            ? saved.useAccessTokenByDefault
            : defaultPreferences.useAccessTokenByDefault,
          apiSearch: {
            instructions: typeof savedSearch.instructions === 'string'
              ? savedSearch.instructions
              : defaultPreferences.apiSearch.instructions,
          },
          requestHistory: {
            mode: savedHistory.mode === 'session' ? 'session' : 'local',
            retentionDays: typeof savedHistory.retentionDays === 'number' && savedHistory.retentionDays >= 1
              ? savedHistory.retentionDays
              : defaultPreferences.requestHistory.retentionDays,
            maxEntries: typeof savedHistory.maxEntries === 'number' && savedHistory.maxEntries >= 10
              ? savedHistory.maxEntries
              : defaultPreferences.requestHistory.maxEntries,
            restoreLastExecution: typeof savedHistory.restoreLastExecution === 'boolean'
              ? savedHistory.restoreLastExecution
              : defaultPreferences.requestHistory.restoreLastExecution,
          },
          sidebar: {
            favouritesCollapsed: savedSidebar.favouritesCollapsed === true,
            recentCollapsed: savedSidebar.recentCollapsed === true,
          },
          settingsOrder,
        });
        void desktop.setTextScale(textScale).then((result) => {
          const problem = resultError(result);
          if (problem) throw new Error(problem);
        }).catch((error: unknown) => notify(`Could not apply text size: ${errorMessage(error)}`, 'error'));
        const workspace = record(workspaceResult);
        setWorkspaceSnapshots(arrayOf<WorkspaceSnapshot>(workspace.snapshots));
        const restoredId = lastSnapshot && 'id' in lastSnapshot ? lastSnapshot.id : '';
        setActiveSnapshotId(String(workspace.activeId || restoredId || ''));
        const model = record(modelResult);
        setAiAvailable(model.available === true);
        if (model.available === true) setAiStatus(`Connected · ${String(model.model || 'model ready')}`);
        void desktop.setWindowAppearance(mode).catch((error: unknown) =>
          notify(`Could not update the window appearance: ${errorMessage(error)}`, 'error'));
        setDocsSettings(record(docsResult));
        const restoreProblem = lastSnapshot && 'problem' in lastSnapshot ? lastSnapshot.problem : '';
        if (restoreProblem) {
          setView('home');
          notify(restoreProblem, 'error');
        } else if (lastSnapshot && 'text' in lastSnapshot) {
          try {
            applySnapshot(lastSnapshot.text, lastSnapshot.name, lastSnapshot.id);
          } catch (error) {
            setSnapshot(null);
            setView('home');
            notify(`The saved snapshot could not be restored: ${errorMessage(error)}`, 'error');
          }
        }
      })
      .catch((error: unknown) => notify(`Could not load saved app data: ${errorMessage(error)}`, 'error'))
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [applySnapshot, desktop, notify]);

  useEffect(() => {
    refreshSettingsData().catch((error: unknown) => notify(`Could not load workspace settings: ${errorMessage(error)}`, 'error'));
  }, [refreshSettingsData, snapshot]);

  useEffect(() => {
    if (!overflowOpen) return;
    const dismiss = (event: MouseEvent) => {
      if (overflowRef.current && !overflowRef.current.contains(event.target as Node)) setOverflowOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOverflowOpen(false);
    };
    document.addEventListener('mousedown', dismiss);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', dismiss);
      document.removeEventListener('keydown', onEscape);
    };
  }, [overflowOpen]);

  useEffect(() => desktop.onFindResult((value) => {
    const result = record(value);
    setFindMatch({ active: Number(result.active || 0), total: Number(result.total || 0) });
    window.setTimeout(() => {
      const input = findInputRef.current;
      if (!input) return;
      input.focus({ preventScroll: true });
      const { start, end } = findSelectionRef.current;
      input.setSelectionRange(Math.min(start, input.value.length), Math.min(end, input.value.length));
    }, 0);
  }), [desktop]);

  useEffect(() => {
    let active = true;
    const refreshDocState = async () => {
      try {
        const [job, clones] = await Promise.all([desktop.getDocJob(), desktop.listKeptClones()]);
        if (!active) return;
        const nextJob = record(job);
        setDocJob(nextJob);
        if (nextJob.state === 'running' && docJob.state !== 'running') setDocProgressVisible(true);
        if (nextJob.state !== 'running') {
          const docs = record(await desktop.getDocs());
          if (active) setDocsSettings(docs);
        }
        setKeptClones(arrayOf<string>(record(clones).paths));
      } catch (error) {
        if (active) notify(`Could not refresh documentation status: ${errorMessage(error)}`, 'error');
      }
    };
    void refreshDocState();
    const timer = window.setInterval(() => {
      if (docJob.state === 'running') void refreshDocState();
    }, 2000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [desktop, docJob.state, notify]);

  useEffect(() => {
    const unsubscribeSettings = desktop.onSettingsOpen(() => {
      setView('settings');
      setSettingsSection('appearance');
    });
    const unsubscribeFind = desktop.onFindOpen(() => {
      setFindOpen(true);
      window.setTimeout(() => document.getElementById('find-input')?.focus(), 0);
    });
    const unsubscribeClose = desktop.onCloseRequest(() => {
      if (commandOpen) setCommandOpen(false);
      else if (confirmationPrompt) setConfirmationPrompt(null);
      else if (selectedOperation || environmentEditor || variableEditor || localProjects || githubProjectState) {
        setSelectedOperation(null);
        setEnvironmentEditor(null);
        setVariableEditor(null);
        setLocalProjects(null);
        setGithubProjectState(null);
      } else setCloseRequest(true);
    });
    return () => {
      unsubscribeSettings();
      unsubscribeFind();
      unsubscribeClose();
    };
  }, [commandOpen, confirmationPrompt, desktop, environmentEditor, githubProjectState, localProjects, selectedOperation, variableEditor]);

  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (matchesShortcut(event, preferences.shortcuts.command)) {
        event.preventDefault();
        setCommandOpen((open) => !open);
      } else if (matchesShortcut(event, preferences.shortcuts.settings)) {
        event.preventDefault();
        openSettings('appearance');
      } else if (matchesShortcut(event, preferences.shortcuts.find)) {
        event.preventDefault();
        setFindOpen(true);
        window.setTimeout(() => document.getElementById('find-input')?.focus(), 0);
      } else if (matchesShortcut(event, preferences.shortcuts.newRequest)) {
        event.preventDefault();
        setCustomRequestEditor(true);
      } else if (matchesShortcut(event, preferences.shortcuts.snapshot)) {
        event.preventDefault();
        void desktop.openSnapshot().then((opened) => {
          if (opened) {
            applySnapshot(opened.text, opened.name, opened.id);
            const skipped = opened.skipped || [];
            notify(skipped.length ? `Opened ${opened.name}. Skipped imports: ${skipped.join(' ')}` : `Opened ${opened.name}.`, skipped.length ? 'info' : 'success');
            void refreshWorkspaceSnapshots();
          }
        }).catch((error: unknown) => notify(`The snapshot could not be opened: ${errorMessage(error)}`, 'error'));
      } else if (matchesShortcut(event, preferences.shortcuts.send) && selectedOperation) {
        event.preventDefault();
        requestSendRef.current?.();
      } else if (event.key === 'Escape') {
        if (commandOpen) setCommandOpen(false);
        else if (findOpen) {
          setFindOpen(false);
          void desktop.stopFind();
        } else if (confirmationPrompt) setConfirmationPrompt(null);
        else if (selectedOperation) setSelectedOperation(null);
        else if (overflowOpen) setOverflowOpen(false);
        else if (shortcutsOpen) setShortcutsOpen(false);
      } else if (event.altKey && event.key === 'ArrowLeft') {
        event.preventDefault();
        setView('home');
      }
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [applySnapshot, commandOpen, confirmationPrompt, desktop, findOpen, notify, overflowOpen, preferences.shortcuts, refreshWorkspaceSnapshots, selectedOperation, shortcutsOpen, snapshot]);

  useEffect(() => {
    if (commandOpen) {
      setCommandQuery('');
      setActiveCommand(0);
      window.setTimeout(() => commandRef.current?.focus(), 0);
    }
  }, [commandOpen]);

  useEffect(() => () => {
    if (findTimerRef.current !== null) window.clearTimeout(findTimerRef.current);
  }, []);

  useEffect(() => {
    if (customRequestEditor && !customRequestId) {
      setCustomRequestMode('form');
      setCurlCommand('');
      setCustomRequestDraft({ name: '', method: 'GET', url: '', auth: 'none', body: emptyRequestBody() });
      setCustomRequestHeaders('');
      setCustomRequestEnvironmentId(activeEnvironmentId);
      setCustomRequestToken(tokensByEnvironment[activeEnvironmentId] || '');
      setCustomRequestTokenTypeId('');
      setCustomRequestTokenStatus('');
      setCustomRequestTestResult(null);
      setCustomRequestConfirmation('');
      setCustomRequestConfirmationRequired(false);
    }
  }, [customRequestEditor, customRequestId]);

  useEffect(() => {
    requestPlanningSequence.current++;
    setRequestPlanningBusy(false);
  }, [selectedOperation?.operationId]);

  useEffect(() => setActiveCommand(0), [commandQuery]);

  const activeEnvironment = environments.find((environment) =>
    (environment.id || environment.environmentId) === activeEnvironmentId);
  const tokenEnvironmentKey = activeEnvironment?.environmentId || activeEnvironment?.id || activeEnvironmentId || 'workspace';
  const token = tokensByEnvironment[tokenEnvironmentKey] || '';
  const setToken = useCallback((value: string) => {
    setTokensByEnvironment((current) => ({ ...current, [tokenEnvironmentKey]: value }));
  }, [tokenEnvironmentKey]);
  const documentedOperations = useMemo(() => {
    const generatedDocs = record(docsSettings.docs);
    return (snapshot?.operations || []).map((operation) => {
      const generated = record(operation.revisionId ? generatedDocs[operation.revisionId] : undefined);
      const description = typeof generated.description === 'string' ? generated.description : '';
      const summary = typeof generated.summary === 'string' ? generated.summary : '';
      const generatedSource: Operation['documentationSource'] = generated.source === 'local' || generated.source === 'openai' || generated.source === 'claude' || generated.source === 'template'
        ? generated.source
        : undefined;
      return {
        ...operation,
        description: operation.description || description,
        summary: operation.summary || summary,
        documentationSource: operation.description ? 'spec' as const : generatedSource,
      };
    });
  }, [docsSettings.docs, snapshot]);
  const scopedOperations = useMemo(() => {
    const visibleOperations = documentedOperations.filter((operation) =>
      !library.hiddenApis.some((item) => sameLibraryItem(item, libraryItem(operation))));
    if (!selectedService) return visibleOperations;
    const selectedName = snapshot?.services.find((service) => service.serviceId === selectedService)?.name;
    return visibleOperations.filter((operation) =>
      inApiSearchScope(operation, selectedService, selectedName));
  }, [documentedOperations, library.hiddenApis, selectedService, snapshot?.services]);
  const searchCandidates = useMemo(() => scopedOperations.map((operation) => ({
    id: operation.operationId,
    method: operation.httpMethod,
    path: operation.pathTemplate,
    summary: operation.summary || '',
    description: operation.description || '',
    service: operation.serviceName,
    version: operation.contractVersion || '',
    metadata: (snapshot?.customFieldDefinitions || []).map((field) => {
      const value = operation.customFields?.[field.key];
      return value ? `${field.label} ${value}` : '';
    }).join(' '),
  })), [scopedOperations, snapshot?.customFieldDefinitions]);

  const runAiSearch = useCallback(async (question = search) => {
    const normalized = question.trim();
    if (!normalized || !snapshot) return;
    const sequence = ++aiSearchSequence.current;
    setAiSearchBusy(true);
    setAiSearchMessage('');
    try {
      const ranked = rankApiSearch(normalized, searchCandidates, preferences.apiSearch).map((entry) => entry.candidate);
      const rankedIds = new Set(ranked.map((candidate) => candidate.id));
      const allowed = searchCandidates.filter((candidate) => matchesApiSearchIntent(normalized, candidate, preferences.apiSearch));
      const candidates = [...ranked, ...allowed.filter((candidate) => !rankedIds.has(candidate.id))].slice(0, 40);
      const raw = record(await desktop.askAgents({
        question: normalized,
        candidates,
        instructions: preferences.apiSearch.instructions,
      }));
      if (sequence !== aiSearchSequence.current || normalized !== latestSearch.current.trim() || snapshot !== latestSnapshot.current) return;
      const problem = resultError(raw);
      if (problem) throw new Error(problem);
      setAiSearchIds(arrayOf<string>(raw.ids));
      if (typeof raw.message === 'string' && raw.message) setAiSearchMessage(raw.message);
      if (raw.action !== 'search') notify(String(raw.message || 'AI could not search this request.'), 'info');
    } catch (error) {
      if (sequence !== aiSearchSequence.current || normalized !== latestSearch.current.trim() || snapshot !== latestSnapshot.current) return;
      setAiSearchIds([]);
      notify(`AI search is unavailable; showing regular matches. ${errorMessage(error)}`, 'info');
    } finally {
      if (sequence === aiSearchSequence.current) setAiSearchBusy(false);
    }
  }, [desktop, notify, preferences.apiSearch, search, searchCandidates, snapshot]);

  useEffect(() => {
    aiSearchSequence.current++;
    setAiSearchIds([]);
    setAiSearchMessage('');
    setAiSearchBusy(false);
    const queryTerms = search.trim().split(/\s+/).filter(Boolean);
    const looksLikeRequest = /\b(create|add|update|edit|delete|remove|get|fetch|find|retrieve|list|show|send|upload|download)\b/i.test(search)
      && queryTerms.length >= 3;
    if (!aiAvailable || record(docsSettings.aiFeatures).search !== true || !looksLikeRequest || !snapshot) {
      return;
    }
    const timer = window.setTimeout(() => { void runAiSearch(search); }, 900);
    return () => window.clearTimeout(timer);
  }, [aiAvailable, docsSettings.aiFeatures, runAiSearch, search, snapshot]);

  const filteredOperations = useMemo(() => {
    const normalized = search.trim();
    const apiTerms = normalized.toLowerCase().split(/\s+/).filter(Boolean);
    const aiRank = new Map(aiSearchIds.map((id, index) => [id, index]));
    return scopedOperations.map((operation, index) => ({
      operation,
      index,
      score: normalized ? scoreApiSearch(normalized, searchCandidates[index], preferences.apiSearch) : 0,
      directMatch: apiTerms.every((term) => [
        operation.httpMethod,
        operation.pathTemplate,
        operation.summary,
        operation.description,
        operation.serviceName,
        operation.contractVersion,
        ...Object.values(operation.customFields || {}),
      ].join(' ').toLowerCase().includes(term)),
    })).filter(({ operation, index, score, directMatch }) => {
      const allowedByAi = aiRank.has(operation.operationId)
        && matchesApiSearchIntent(normalized, searchCandidates[index], preferences.apiSearch);
      return !normalized || directMatch || score > 0 || allowedByAi;
    }).sort((left, right) => {
      const leftRank = aiRank.get(left.operation.operationId);
      const rightRank = aiRank.get(right.operation.operationId);
      const rightScore = combinedSearchScore(right.score + (right.directMatch ? 1 : 0), rightRank);
      const leftScore = combinedSearchScore(left.score + (left.directMatch ? 1 : 0), leftRank);
      return rightScore - leftScore || left.index - right.index;
    }).map(({ operation }) => operation);
  }, [aiSearchIds, preferences.apiSearch, scopedOperations, searchCandidates, search]);

  useEffect(() => {
    if (!selectedOperation?.revisionId) return;
    const generated = record(record(docsSettings.docs)[selectedOperation.revisionId]);
    if (typeof generated.description !== 'string' || selectedOperation.description === generated.description) return;
    setSelectedOperation({ ...selectedOperation, description: generated.description });
  }, [docsSettings.docs, selectedOperation]);

  const runOperation = useCallback(async (
    operation: Operation,
    url: string,
    headers: Record<string, string>,
    body: RequestBodyDefinition,
    environmentId: string,
    environmentName: string,
    confirmedName = '',
    accept = false,
    requestToken = '',
    useAccessToken = true,
    confirmInsecure = false,
    executionDraft?: RequestExecutionDraft,
  ) => {
    const requestKey = JSON.stringify([activeSnapshotId, operation.operationId]);
    setBusy(true);
    try {
      const result = record(await desktop.runRequest({
        method: operation.httpMethod,
        url,
        headers,
        body,
        environmentId,
        environmentName,
        confirmEnvironment: confirmedName,
        confirmWrite: false,
        acceptIncomplete: accept,
        token: requestToken,
        noAuth: !useAccessToken,
        operation,
        confirmInsecure,
        ...(preferences.requestHistory.restoreLastExecution && executionDraft
          ? { draft: executionDraft }
          : {}),
      }));
      responsesByRequest.current.set(requestKey, result);
      if (currentRequestKey.current === requestKey) setResponse(result);
      const message = resultError(result);
      const status = typeof result.status === 'number' ? result.status : null;
      const mappingWarnings = arrayOf<string>(result.mappingWarnings);
      if (mappingWarnings.length > 0) {
        notify(`The request completed, but response variables could not be updated: ${mappingWarnings.join(' ')}${typeof result.historyWarning === 'string' ? ` ${result.historyWarning}` : ''}`, 'error');
      } else if (typeof result.historyWarning === 'string') {
        notify(`${message || (status !== null ? `HTTP ${status}.` : 'Request finished.')} ${result.historyWarning}`, 'error');
      } else if (message) {
        notify(message, 'error');
      } else if (status !== null && status >= 200 && status < 300) {
        notify(`Request completed with HTTP ${String(status)}.`, 'success');
      } else {
        notify(`Request failed with HTTP ${String(result.status ?? 'unknown')}.`, 'error');
      }
    } catch (error) {
      notify(`The request could not be sent: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  }, [activeSnapshotId, desktop, notify, preferences.requestHistory.restoreLastExecution]);

  const sendSelectedRequest = useCallback(async () => {
    if (!selectedOperation) return;
    const requestEnvironment = environments.find((environment) =>
      (environment.id || environment.environmentId) === requestEnvironmentId);
    const environmentName = requestEnvironment?.name || '';
    const environmentId = requestEnvironment?.environmentId || requestEnvironment?.id || '';
    if (!requestEnvironment || !environmentName) {
      notify('Choose an enabled environment before sending a request.', 'error');
      return;
    }
    const effectiveRequestToken = requestUseAccessToken ? requestToken : '';
    const params = requestBuilderParameters(selectedOperation, preferences.showHeaderParameters);
    const missing = params.find((parameter) => parameter.required && !requestValues[parameter.name]?.trim());
    if (missing) {
      notify(`Enter a value for the required ${missing.in} parameter “${missing.name}”.`, 'error');
      return;
    }
    let url = '';
    const headers: Record<string, string> = {};
    let body: RequestBodyDefinition = emptyRequestBody();
    try {
      const [variableResult, mappingResult] = await Promise.all([desktop.listVariables(), desktop.listResponseMappings()]);
      const saved = arrayOf<Variable>(record(variableResult).variables);
      const mappings = arrayOf<ResponseMapping>(record(mappingResult).mappings);
      const environmentId = requestEnvironment.environmentId || requestEnvironment.id || '';
      const resolve = (text: string, jsonBody = false) =>
        resolveVariables(text, saved, environmentId, mappings, activeSnapshotId, jsonBody, effectiveRequestToken);
      const pathValues = Object.fromEntries(params.filter((parameter) => parameter.in === 'path')
        .map((parameter) => [parameter.name, resolve(requestValues[parameter.name] || '')]));
      url = routeUrl(selectedOperation, requestEnvironment, pathValues);
      const query = new URLSearchParams();
      for (const parameter of params.filter((item) => item.in === 'query')) {
        const value = resolve(requestValues[parameter.name] || '');
        if (value) query.set(parameter.name, value);
      }
      const queryString = query.toString();
      if (queryString) url += `${url.includes('?') ? '&' : '?'}${queryString}`;
      for (const parameter of params.filter((item) => item.in === 'header')) {
        const value = resolve(requestValues[parameter.name] || '');
        if (value) headers[parameter.name] = value;
      }
      for (const line of requestHeaders.split(/\r?\n/)) {
        const separator = line.indexOf(':');
        if (separator > 0) headers[line.slice(0, separator).trim()] = resolve(line.slice(separator + 1).trim());
      }
      body = resolveRequestBodyVariables(requestBody, (text) => resolve(text, requestBody.format === 'json'));
    } catch (error) {
      notify(`Could not prepare request variables: ${errorMessage(error)}`, 'error');
      return;
    }
    try {
      const confirmation = await desktop.confirmationRequired({ environmentName, method: selectedOperation.httpMethod });
      const contractNeedsConfirmation = selectedOperation.schemaComplete === false && !acceptIncomplete;
      const sensitiveRequest = (!requestUseAccessToken ? false : !!effectiveRequestToken)
        || Object.keys(headers).some((name) => /authorization|cookie|token|key|secret/i.test(name))
        || /token|password|secret|api.?key/i.test(requestBodyText(body));
      const insecure = url.startsWith('http:') && sensitiveRequest;
      const executionDraft: RequestExecutionDraft = {
        environmentId,
        useAccessToken: requestUseAccessToken,
        acceptIncomplete,
        values: { ...requestValues },
        document: requestDocument,
        headers: requestHeaders,
        body: requestBody,
      };
      if (confirmation.required || contractNeedsConfirmation || insecure) {
        setConfirmText('');
        setConfirmationPrompt({
          operation: selectedOperation,
          url,
          headers,
          body,
          environmentId,
          environmentName,
          insecure,
          token: effectiveRequestToken,
          useAccessToken: requestUseAccessToken,
          acceptIncomplete: contractNeedsConfirmation || acceptIncomplete,
          required: confirmation.required,
          executionDraft,
        });
        return;
      }
    } catch (error) {
      notify(`Could not check the environment confirmation settings: ${errorMessage(error)}`, 'error');
      return;
    }
    await runOperation(selectedOperation, url, headers, body, environmentId, environmentName, '', acceptIncomplete,
      effectiveRequestToken, requestUseAccessToken, false, {
        environmentId,
        useAccessToken: requestUseAccessToken,
        acceptIncomplete,
        values: { ...requestValues },
        document: requestDocument,
        headers: requestHeaders,
        body: requestBody,
      });
  }, [acceptIncomplete, activeSnapshotId, desktop, environments, notify, preferences.showHeaderParameters, requestBody, requestDocument, requestEnvironmentId, requestHeaders, requestToken, requestUseAccessToken, requestValues, runOperation, selectedOperation]);

  useEffect(() => {
    requestSendRef.current = () => { void sendSelectedRequest(); };
  }, [sendSelectedRequest]);

  const openSnapshot = async () => {
    setBusy(true);
    try {
      const opened = await desktop.openSnapshot();
      if (opened) {
        applySnapshot(opened.text, opened.name, opened.id);
        await refreshWorkspaceSnapshots();
        const skipped = opened.skipped || [];
        notify(skipped.length ? `Opened ${opened.name}. Skipped imports: ${skipped.join(' ')}` : `Opened ${opened.name}.`, skipped.length ? 'info' : 'success');
      }
    } catch (error) {
      notify(`The snapshot could not be opened: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const stopDocumentation = async () => {
    setDocJob((current) => ({ ...current, state: 'stopped', reason: 'Stopped by user.' }));
    setDocProgressVisible(true);
    try {
      const result = record(await desktop.stopDocJob());
      setDocJob(result);
      notify('Documentation generation stopped.', 'info');
    } catch (error) {
      notify(`Documentation could not be stopped: ${errorMessage(error)}`, 'error');
    }
  };

  const selectSnapshot = async (id: string) => {
    if (id === activeSnapshotId) return;
    setBusy(true);
    try {
      const raw = record(await desktop.selectSnapshot(id));
      const problem = resultError(raw);
      if (problem) throw new Error(problem);
      const selected = record(raw.snapshot);
      if (typeof selected.text !== 'string' || typeof selected.name !== 'string') throw new Error('The snapshot could not be opened.');
      applySnapshot(selected.text, selected.name, String(selected.id || id));
      await refreshWorkspaceSnapshots();
    } catch (error) {
      notify(`Could not switch snapshots: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const removeSnapshot = async (id: string) => {
    setBusy(true);
    try {
      const result = record(await desktop.removeSnapshot(id));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      const nextId = String(result.activeId || '');
      await refreshWorkspaceSnapshots();
      if (id === activeSnapshotId) {
        if (nextId) {
          const selected = record(await desktop.selectSnapshot(nextId));
          const snapshotData = record(selected.snapshot);
          if (typeof snapshotData.text === 'string' && typeof snapshotData.name === 'string') {
            applySnapshot(snapshotData.text, snapshotData.name, nextId);
          }
        } else {
          setSnapshot(null);
          setSnapshotName('');
          setActiveSnapshotId('');
          setSelectedOperation(null);
          setView('home');
        }
      }
      await refreshSettingsData();
      setSnapshotRemoveId(null);
      notify('Only that workspace snapshot was removed. Your own environments were kept.', 'success');
    } catch (error) {
      notify(`Could not remove the snapshot: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const beginLocalScan = async () => {
    try {
      const picked = await desktop.pickFolder();
      if (!picked.ok || !picked.path) return;
      setBusy(true);
      const result = record(await desktop.findLocalProjects({ folder: picked.path }));
      const problem = resultError(result);
      if (problem) {
        notify(problem, 'error');
        return;
      }
      const projects = arrayOf<Project>(record(result).projects);
      if (projects.length === 0) {
        notify('No supported API projects with endpoints were found in that folder.', 'info');
        return;
      }
      setLocalProjects(projects.map((project) => ({ ...project, absolute: project.absolute || picked.path })));
      setLocalProjectSelection(projects.map((project) => `${project.path}-${project.name}`));
    } catch (error) {
      notify(`Could not scan that folder: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const scanLocalProjects = async (projects: Project[]) => {
    const sources = projects.map((project) => ({
      repo: project.absolute || project.path,
      service: project.name,
    }));
    setBusy(true);
    try {
      const result = record(await desktop.scanGitHub({ mode: 'folder', sources, splitProjects: false, generateDocs: docsSettings.generateAfterScan !== false, refresh: scanRefresh }));
      const message = resultError(result);
      if (message) {
        notify(message, 'error');
        return;
      }
      if (typeof result.text !== 'string') throw new Error('The scan did not return a catalogue.');
      applySnapshot(result.text, `Local scan: ${projects.map((project) => project.name).join(', ')}`);
      await refreshWorkspaceSnapshots();
      await showScanDocumentationStatus(result.documentation);
      setScanRefresh(false);
      setLocalProjects(null);
    } catch (error) {
      notify(`The local scan failed: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const openGithubScan = () => {
    setGithubProjectState({ repo: '', path: '', token: '', branch: '', mode: 'clone', keepClone: false, generateDocs: docsSettings.generateAfterScan !== false, projects: [] });
  };

  const findGithubProjects = async (event: FormEvent) => {
    event.preventDefault();
    if (!githubProjectState) return;
    setBusy(true);
    try {
      const result = record(await desktop.findGitHubProjects({
        repo: githubProjectState.repo,
        path: githubProjectState.path,
        token: githubProjectState.token,
        branch: githubProjectState.branch,
        mode: githubProjectState.mode,
      }));
      const problem = resultError(result);
      if (problem) {
        notify(problem, 'error');
        return;
      }
      const projects = arrayOf<Project>(result.projects);
      setGithubProjectState({ ...githubProjectState, projects });
      if (!projects.length) notify('No supported API projects were found at that repository path.', 'info');
    } catch (error) {
      notify(`Could not inspect the GitHub repository: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const scanGithubProjects = async (projects: Project[]) => {
    if (!githubProjectState) return;
    const sources = projects.map((project) => ({
      repo: `${githubProjectState.repo}${githubProjectState.branch ? `@${githubProjectState.branch}` : ''}`,
      path: project.path,
      service: project.name,
    }));
    setBusy(true);
    try {
      const result = record(await desktop.scanGitHub({
        mode: githubProjectState.mode,
        sources,
        token: githubProjectState.token,
        splitProjects: false,
        keepClone: githubProjectState.keepClone,
        generateDocs: githubProjectState.generateDocs,
        refresh: scanRefresh,
      }));
      const problem = resultError(result);
      if (problem) {
        notify(problem, 'error');
        return;
      }
      if (typeof result.text !== 'string') throw new Error('The scan did not return a catalogue.');
      applySnapshot(result.text, `GitHub scan: ${projects.map((project) => project.name).join(', ')}`);
      await refreshWorkspaceSnapshots();
      await showScanDocumentationStatus(result.documentation);
      setScanRefresh(false);
      setGithubProjectState(null);
    } catch (error) {
      notify(`The GitHub scan failed: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const openSettings = (section: SettingsSection = 'appearance') => {
    setView('settings');
    setSettingsSection(section);
    setSelectedOperation(null);
  };

  const persistLibrary = async (next: Library) => {
    const result = await desktop.saveLibrary(next);
    const problem = resultError(result);
    if (problem) throw new Error(problem);
    const saved = record(record(result).library);
    setLibrary({
      favourites: arrayOf<LibraryItem>(saved.favourites),
      collections: arrayOf<Library['collections'][number]>(saved.collections),
      hiddenApis: arrayOf<LibraryItem>(saved.hiddenApis),
    });
  };

  const removeFavouriteItem = async (item: LibraryItem) => {
    const next = {
      ...library,
      favourites: library.favourites.filter((favourite) => !(favourite.httpMethod === item.httpMethod
        && favourite.pathTemplate === item.pathTemplate
        && favourite.serviceName === item.serviceName
        && favourite.contractVersion === item.contractVersion)),
    };
    try {
      await persistLibrary(next);
      notify('Removed from Favorites.', 'success');
    } catch (error) {
      notify(`Could not update Favorites: ${errorMessage(error)}`, 'error');
    }
  };

  const removeCollectionItem = async (collectionId: string, item: LibraryItem) => {
    const next = {
      ...library,
      collections: library.collections.map((collection) => collection.id === collectionId
        ? { ...collection, items: collection.items.filter((existing) => !(existing.operationId === item.operationId
          || (existing.httpMethod === item.httpMethod
            && existing.pathTemplate === item.pathTemplate
            && existing.serviceName === item.serviceName
            && existing.contractVersion === item.contractVersion))) }
        : collection),
    };
    try {
      await persistLibrary(next);
      notify('Removed API from collection.', 'success');
    } catch (error) {
      notify(`Could not update the collection: ${errorMessage(error)}`, 'error');
    }
  };

  const deleteCollection = async (collectionId: string) => {
    const next = {
      ...library,
      collections: library.collections.filter((collection) => collection.id !== collectionId),
    };
    try {
      await persistLibrary(next);
      notify('Collection deleted.', 'success');
      return true;
    } catch (error) {
      notify(`Could not delete the collection: ${errorMessage(error)}`, 'error');
      return false;
    }
  };

  const hideOperation = async (operation: Operation) => {
    const item = libraryItem(operation);
    if (library.hiddenApis.some((hidden) => sameLibraryItem(hidden, item))) return;
    try {
      await persistLibrary({ ...library, hiddenApis: [...library.hiddenApis, item] });
      setSelectedOperation(null);
      notify('API hidden. You can restore it from Library > Hidden APIs.', 'success');
    } catch (error) {
      notify(`Could not hide the API: ${errorMessage(error)}`, 'error');
    }
  };

  const unhideApi = async (item: LibraryItem) => {
    try {
      await persistLibrary({
        ...library,
        hiddenApis: library.hiddenApis.filter((hidden) => !sameLibraryItem(hidden, item)),
      });
      notify('API restored to the catalog.', 'success');
    } catch (error) {
      notify(`Could not restore the API: ${errorMessage(error)}`, 'error');
    }
  };

  const toggleFavourite = async (operation: Operation) => {
    const item = libraryItem(operation);
    const exists = library.favourites.some((favourite) =>
      favourite.httpMethod === item.httpMethod
      && favourite.pathTemplate === item.pathTemplate
      && favourite.serviceName === item.serviceName
      && favourite.contractVersion === item.contractVersion);
    const next = {
      ...library,
      favourites: exists
        ? library.favourites.filter((favourite) => !(favourite.httpMethod === item.httpMethod
          && favourite.pathTemplate === item.pathTemplate && favourite.serviceName === item.serviceName
          && favourite.contractVersion === item.contractVersion))
        : [...library.favourites, item],
    };
    try {
      await persistLibrary(next);
      notify(exists ? 'Removed from Favorites.' : 'Added to Favorites.', 'success');
    } catch (error) {
      notify(`Could not update Favorites: ${errorMessage(error)}`, 'error');
    }
  };

  const createCollection = async (event: FormEvent) => {
    event.preventDefault();
    const name = (collectionEditor || '').trim();
    if (!name) return;
    try {
      await persistLibrary({ ...library, collections: [...library.collections, { id: `col:${crypto.randomUUID()}`, name, items: [] }] });
      setCollectionEditor(null);
      notify('Collection created.', 'success');
    } catch (error) {
      notify(`Could not create collection: ${errorMessage(error)}`, 'error');
    }
  };

  const addToCollection = async (collectionId: string, operation: Operation) => {
    const item = libraryItem(operation);
    const next = {
      ...library,
      collections: library.collections.map((collection) => collection.id === collectionId
        ? { ...collection, items: collection.items.some((existing) => existing.operationId === item.operationId)
          ? collection.items
          : [...collection.items, item] }
        : collection),
    };
    try {
      await persistLibrary(next);
      notify('Added API to collection.', 'success');
    } catch (error) {
      notify(`Could not update the collection: ${errorMessage(error)}`, 'error');
    }
  };

  const openOperation = async (operation: Operation, historyId = '', workspaceId = activeSnapshotId) => {
    const sequence = ++requestRestoreSequence.current;
    setSelectedOperation(operation);
    const defaultEnvironmentId = activeEnvironmentId;
    const fallbackBody = requestBodyFromOperation(operation);
    setRequestEnvironmentId(defaultEnvironmentId);
    setRequestToken(tokensByEnvironment[defaultEnvironmentId] || token);
    setRequestUseAccessToken(preferences.useAccessTokenByDefault);
    const document = search.trim();
    setRequestDocument(document);
    setRequestValues(requestValuesFromDocument(
      document,
      requestBuilderParameters(operation, preferences.showHeaderParameters).map((parameter) => parameter.name),
    ));
    setRequestHeaders('');
    setRequestBody(fallbackBody);
    setAcceptIncomplete(preferences.acceptAllIncompleteContracts
      || preferences.acceptedIncompleteServices.includes(operation.serviceId || operation.serviceName));
    const requestKey = JSON.stringify([workspaceId, operation.operationId]);
    setResponse(preferences.requestHistory.restoreLastExecution
      ? responsesByRequest.current.get(requestKey) || null
      : null);
    if (!preferences.requestHistory.restoreLastExecution) return;
    try {
      let entry: RequestHistoryEntry | null = null;
      if (historyId) {
        const result = record(await desktop.getRequestHistory(historyId));
        entry = Object.keys(record(result.entry)).length
          ? record(result.entry) as unknown as RequestHistoryEntry
          : null;
      } else {
        const result = record(await desktop.listRequestHistory({
          workspaceId,
          operationId: operation.operationId,
          limit: 1,
          offset: 0,
        }));
        const latest = arrayOf<RequestHistoryEntry>(result.entries)[0];
        if (latest?.id) {
          const saved = record(await desktop.getRequestHistory(latest.id));
          entry = Object.keys(record(saved.entry)).length
            ? record(saved.entry) as unknown as RequestHistoryEntry
            : null;
        }
      }
      if (!entry || sequence !== requestRestoreSequence.current) return;
      const savedDraft = entry.request?.draft;
      if (savedDraft) {
        const restoredEnvironmentId = savedDraft.environmentId || defaultEnvironmentId;
        setRequestEnvironmentId(restoredEnvironmentId);
        setRequestToken(tokensByEnvironment[restoredEnvironmentId] || '');
        setRequestUseAccessToken(savedDraft.useAccessToken);
        setRequestValues(savedDraft.values || {});
        setRequestDocument(savedDraft.document || '');
        setRequestHeaders(savedDraft.headers || '');
        setRequestBody(requestBodyFromHistory(savedDraft.body, fallbackBody));
        setAcceptIncomplete(savedDraft.acceptIncomplete);
      } else if (entry.environmentName) {
        const matchedEnvironment = environments.find((item) => item.name === entry.environmentName);
        const restoredEnvironmentId = matchedEnvironment?.environmentId || matchedEnvironment?.id || defaultEnvironmentId;
        setRequestEnvironmentId(restoredEnvironmentId);
        setRequestToken(tokensByEnvironment[restoredEnvironmentId] || '');
      }
      if (entry.response) {
        const restoredResponse = { ...entry.response, historyId: entry.id, restored: true };
        responsesByRequest.current.set(requestKey, restoredResponse);
        if (sequence === requestRestoreSequence.current) setResponse(restoredResponse);
      }
    } catch (error) {
      if (sequence === requestRestoreSequence.current) {
        notify(`The last request could not be restored: ${errorMessage(error)}`, 'error');
      }
    }
  };

  const openRecentApi = async (recent: RecentApi) => {
    try {
      if (recent.workspaceId !== activeSnapshotId) {
        const selected = record(await desktop.selectSnapshot(recent.workspaceId));
        const problem = resultError(selected);
        if (problem) throw new Error(problem);
        const saved = record(selected.snapshot);
        if (typeof saved.text !== 'string' || typeof saved.name !== 'string') throw new Error('The snapshot is unavailable.');
        const parsed = parseSnapshot(saved.text);
        setSnapshot(parsed);
        setSnapshotName(saved.name);
        setActiveSnapshotId(String(saved.id || recent.workspaceId));
        setView('catalog');
        const operation = parsed.operations.find((item) =>
          item.operationId === recent.operationId
          && item.httpMethod === recent.operation.method
          && item.pathTemplate === recent.operation.path);
        if (!operation) throw new Error('This API no longer exists in the snapshot.');
        await openOperation(operation, recent.historyId, String(saved.id || recent.workspaceId));
        return;
      }
      const operation = snapshot?.operations.find((item) =>
        item.operationId === recent.operationId
        && item.httpMethod === recent.operation.method
        && item.pathTemplate === recent.operation.path);
      if (!operation) throw new Error('This API no longer exists in the snapshot.');
      await openOperation(operation, recent.historyId, recent.workspaceId);
    } catch (error) {
      notify(`Could not open recent API: ${errorMessage(error)}`, 'error');
    }
  };

  const hideRecentApi = async (key: string) => {
    const result = record(await desktop.hideRecentApi(key));
    const problem = resultError(result);
    if (problem) {
      notify(problem, 'error');
      return;
    }
    await refreshRecentApis();
  };

  const applyRequestDocument = async () => {
    if (!selectedOperation) return;
    const parameters = requestBuilderParameters(selectedOperation, preferences.showHeaderParameters);
    const parameterNames = parameters.map((parameter) => parameter.name);
    const localValues = requestValuesFromDocument(requestDocument, parameterNames);
    setRequestValues((current) => ({ ...current, ...localValues }));
    if (!requestDocument.trim()) {
      notify('Enter a request description before applying it.', 'info');
      return;
    }
    if (!aiAvailable || record(docsSettings.aiFeatures).requestPlanning !== true) {
      notify(Object.keys(localValues).length
        ? 'Request inputs recognized and filled. Review the values before sending.'
        : 'No values were recognized. Use a parameter name followed by its value, or enable AI request planning in Settings.', 'info');
      return;
    }
    const sequence = ++requestPlanningSequence.current;
    setRequestPlanningBusy(true);
    try {
      const detail = record(selectedOperation.definition);
      const operationDetail = record(detail.operation);
      const result = record(await desktop.fillFromDescription({
        description: requestDocument,
        operation: {
          method: selectedOperation.httpMethod,
          path: selectedOperation.pathTemplate,
          parameters,
          hasBody: ['POST', 'PUT', 'PATCH', 'DELETE'].includes(selectedOperation.httpMethod),
          bodySchema: operationDetail.requestBody,
        },
      }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      if (sequence !== requestPlanningSequence.current) return;
      const planned = record(result.values);
      const plannedValues = {
        ...record(planned.path),
        ...record(planned.query),
        ...record(planned.headers),
      };
      setRequestValues((current) => ({
        ...current,
        ...localValues,
        ...Object.fromEntries(Object.entries(plannedValues).filter((entry) => typeof entry[1] === 'string')) as Record<string, string>,
      }));
      if (typeof planned.body === 'string') {
        setRequestBody((current) => current.mode === 'none'
          ? { ...requestBodyFromOperation(selectedOperation), value: planned.body as string }
          : { ...current, value: planned.body as string });
      }
      notify('Request suggestions applied. Review every value before sending.', 'success');
    } catch (error) {
      if (sequence !== requestPlanningSequence.current) return;
      notify(`AI planning was unavailable; recognized values were still applied. ${errorMessage(error)}`, 'info');
    } finally {
      if (sequence === requestPlanningSequence.current) setRequestPlanningBusy(false);
    }
  };

  const saveEnvironment = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!environmentEditor) return;
    const form = new FormData(event.currentTarget);
    const input = {
      ...(environmentEditor.id ? { id: environmentEditor.id } : {}),
      name: String(form.get('name') || ''),
      baseUrl: String(form.get('baseUrl') || ''),
      production: form.get('production') === 'on',
      enabled: form.get('enabled') === 'on',
    };
    try {
      const result = await desktop.saveEnvironment(input);
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setEnvironmentEditor(null);
      await refreshSettingsData();
      notify('Environment saved.', 'success');
    } catch (error) {
      notify(`Could not save environment: ${errorMessage(error)}`, 'error');
    }
  };

  const saveVariable = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!variableEditor) return;
    const form = new FormData(event.currentTarget);
    const input = {
      ...(variableEditor.id ? { id: variableEditor.id } : {}),
      name: String(form.get('name') || ''),
      value: String(form.get('value') || ''),
    };
    try {
      const result = await desktop.saveVariable(input);
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setVariableEditor(null);
      await refreshSettingsData();
      notify('Variable saved.', 'success');
    } catch (error) {
      notify(`Could not save variable: ${errorMessage(error)}`, 'error');
    }
  };

  const savePreference = async (patch: Partial<Preferences>) => {
    const next = { ...preferences, ...patch };
    try {
      const result = await desktop.savePreferences(next);
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setPreferences(next);
      if (next.textScale !== preferences.textScale) {
        const scaleResult = await desktop.setTextScale(next.textScale);
        const scaleProblem = resultError(scaleResult);
        if (scaleProblem) throw new Error(scaleProblem);
      }
      const chromeResult = await desktop.setWindowAppearance(next.mode);
      const chromeProblem = resultError(chromeResult);
      if (chromeProblem) throw new Error(chromeProblem);
    } catch (error) {
      notify(`Could not save settings: ${errorMessage(error)}`, 'error');
    }
  };

  const deleteEnvironment = async (environment: Environment) => {
    if (!environment.id) return;
    try {
      const result = await desktop.deleteEnvironment(environment.id);
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      await refreshSettingsData();
      notify('Environment removed.', 'success');
    } catch (error) {
      notify(`Could not remove environment: ${errorMessage(error)}`, 'error');
    }
  };

  const deleteVariable = async (variable: Variable) => {
    try {
      const result = await desktop.deleteVariable(variable.id);
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      await refreshSettingsData();
      notify('Variable removed.', 'success');
    } catch (error) {
      notify(`Could not remove variable: ${errorMessage(error)}`, 'error');
    }
  };

  const saveTokenType = async (config: TokenCurlConfig & { name: string; tokenField: string }) => {
    if (!tokenEditor) return;
    try {
      const result = record(await desktop.saveTokenType({ id: tokenEditor.id || undefined, config: { ...config, mode: 'request' } }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setTokenTypes(arrayOf<TokenType>(record(result).types));
      setTokenEditor(null);
      notify(tokenEditor.id ? 'Token type updated.' : 'Token type created.', 'success');
    } catch (error) {
      notify(`Could not save the token type: ${errorMessage(error)}`, 'error');
    }
  };

  const deleteTokenType = async (token: TokenType) => {
    try {
      const result = record(await desktop.saveTokenType({ id: token.id, config: null }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setTokenTypes(arrayOf<TokenType>(record(result).types));
      notify('Token type removed.', 'success');
    } catch (error) {
      notify(`Could not remove the token type: ${errorMessage(error)}`, 'error');
    }
  };

  const saveScanRules = async () => {
    try {
      const rules = JSON.parse(scanRulesText);
      const result = record(await desktop.saveScanRules({ rules }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      const saved = record(record(result).rules);
      setScanRulesText(JSON.stringify(saved, null, 2));
      notify('Scan rules saved.', 'success');
    } catch (error) {
      notify(`Could not save scan rules: ${errorMessage(error)}`, 'error');
    }
  };

  const resetScanRules = async (presetId = 'spring') => {
    try {
      const result = record(await desktop.getScanRules());
      const presets = arrayOf<{ id: string; rules: Record<string, unknown> }>(record(result).presets);
      const preset = presets.find((item) => item.id === presetId) || presets.find((item) => item.id === 'spring');
      if (!preset) throw new Error('The selected scan preset is unavailable.');
      setScanRulesText(JSON.stringify(preset.rules, null, 2));
      notify(`${String(preset.rules.name || 'Preset')} loaded. Save to apply it.`, 'info');
    } catch (error) {
      notify(`Could not reset scan rules: ${errorMessage(error)}`, 'error');
    }
  };

  const changeConfirmation = async (environmentId: string, method: string, checked: boolean) => {
    const current = confirmations.find((row) => row.environmentId === environmentId);
    const currentMethods = record(current?.methods);
    const nextMethods = { ...currentMethods, [method]: checked };
    try {
      const result = await desktop.saveConfirmations({ environmentId, methods: nextMethods });
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setConfirmations(arrayOf<Record<string, unknown>>(record(result).environments));
      notify('Request confirmation settings updated.', 'success');
    } catch (error) {
      notify(`Could not update confirmation settings: ${errorMessage(error)}`, 'error');
    }
  };

  const saveAiSettings = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const generateAfterScan = event.currentTarget.querySelector<HTMLInputElement>('input[name="generateAfterScan"]');
    const input = {
      provider: String(form.get('provider') || 'local'),
      baseUrl: String(form.get('baseUrl') || ''),
      model: String(form.get('model') || ''),
      instructions: String(form.get('instructions') ?? docsSettings.instructions ?? ''),
      afterScanInstructions: String(form.get('afterScanInstructions') ?? docsSettings.afterScanInstructions ?? ''),
      generateAfterScan: generateAfterScan ? generateAfterScan.checked : docsSettings.generateAfterScan !== false,
      aiFeatures: {
        search: event.currentTarget.querySelector<HTMLInputElement>('input[name="aiSearch"]')?.checked
          ?? record(docsSettings.aiFeatures).search !== false,
        requestPlanning: event.currentTarget.querySelector<HTMLInputElement>('input[name="aiRequestPlanning"]')?.checked
          ?? record(docsSettings.aiFeatures).requestPlanning !== false,
        documentation: event.currentTarget.querySelector<HTMLInputElement>('input[name="aiDocumentation"]')?.checked
          ?? record(docsSettings.aiFeatures).documentation !== false,
      },
      requestPlanningInstructions: String(form.get('requestPlanningInstructions')
        ?? docsSettings.requestPlanningInstructions
        ?? ''),
    };
    setBusy(true);
    try {
      const result = record(await desktop.saveDocSettings(input));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      if (aiKey) {
        const keyResult = await desktop.setDocKey({ provider: input.provider, key: aiKey });
        const keyProblem = resultError(keyResult);
        if (keyProblem) throw new Error(keyProblem);
        setAiKey('');
      }
      setDocsSettings(record(await desktop.getDocs()));
      const status = record(await desktop.modelStatus());
      setAiAvailable(status.available === true);
      setAiStatus(status.available === true
        ? `Connected · ${String(status.model || 'model ready')}`
        : String(status.reason || 'Model is not available.'));
      notify('AI settings saved for this session.', 'success');
    } catch (error) {
      notify(`Could not save AI settings: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const testAiConnection = async () => {
    setBusy(true);
    try {
      const status = record(await desktop.modelStatus());
      setAiAvailable(status.available === true);
      setAiStatus(status.available === true ? `Connected · ${String(status.model || 'model ready')}` : String(status.reason || 'Model is not available.'));
      notify(status.available === true ? 'AI provider is available.' : 'AI provider is not available.', status.available === true ? 'success' : 'info');
    } catch (error) {
      notify(`Could not check the AI provider: ${errorMessage(error)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const generateDocumentation = async (operations: Operation[]) => {
    if (operations.length === 0) {
      notify('Load a catalog before generating documentation.', 'info');
      return;
    }
    try {
      const result = record(await desktop.generateDocs({ operations }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setDocJob({ state: 'running', total: operations.length, done: 0, reason: String(result.reason || '') });
      setDocProgressVisible(true);
      notify(String(result.factualFallback
        ? 'AI is unavailable, so documentation is being created from the API contract.'
        : 'Documentation generation started.'), result.factualFallback ? 'info' : 'success');
    } catch (error) {
      notify(`Documentation could not be started: ${errorMessage(error)}`, 'error');
    }
  };

  const copyExternalPrompt = async (kind: 'source' | 'enrich') => {
    const prompt = record(docsSettings.externalPrompts)[kind];
    if (typeof prompt !== 'string' || !prompt) {
      notify('The external documentation prompt is unavailable.', 'error');
      return;
    }
    try {
      const definitions = snapshot?.customFieldDefinitions || [];
      const requestedFields = definitions.length
        ? `\n\nRequested custom fields: ${JSON.stringify(definitions)}.`
        : '\n\nSpecify any desired custom field keys and labels when supplying the source or catalog.';
      const rules = scanRulesText.trim();
      const scanInstructions = rules
        ? `\n\nScan rules used to identify APIs:\n\`\`\`json\n${rules}\n\`\`\``
        : '';
      await navigator.clipboard.writeText(`${prompt}${scanInstructions}${requestedFields}`);
      notify('Prompt and scan rules copied. Review source or catalog data before sharing it with an external tool.', 'success');
    } catch (error) {
      notify(`Could not copy the prompt: ${errorMessage(error)}`, 'error');
    }
  };

  const exportSnapshot = async (selection: Record<string, unknown>): Promise<boolean> => {
    try {
      const result = record(await desktop.exportCatalog(selection));
      if (result.cancelled === true) return false;
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      if (result.ok !== true) throw new Error('The catalog could not be exported.');
      notify('Snapshot exported. Review it before sharing.', 'success');
      return true;
    } catch (error) {
      notify(`Could not export the snapshot: ${errorMessage(error)}`, 'error');
      return false;
    }
  };

  const saveCustomFields = async (
    definitions: CustomFieldDefinition[],
    apiFieldDefinitions: ApiFieldDefinition[] = snapshot ? apiFieldsFor(snapshot) : [],
    changed?: { id: string; values: Record<string, string> },
  ): Promise<boolean> => {
    if (!snapshot) return false;
    const keys = new Set(definitions.map((field) => field.key));
    const values = Object.fromEntries(snapshot.operations.map((operation) => {
      const current = changed?.id === operation.operationId ? changed.values : operation.customFields || {};
      return [operation.operationId, Object.fromEntries(Object.entries(current).filter(([key]) => keys.has(key)))];
    }));
    try {
      const result = record(await desktop.saveSnapshotCustomFields({ definitions, values, apiFieldDefinitions }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      if (result.ok !== true || typeof result.text !== 'string') throw new Error('The snapshot could not be updated.');
      const updated = parseSnapshot(result.text);
      setSnapshot(updated);
      setSelectedOperation((current) => current ? updated.operations.find((operation) => operation.operationId === current.operationId) || current : null);
      notify('API field configuration saved.', 'success');
      return true;
    } catch (error) {
      notify(`Could not save API fields: ${errorMessage(error)}`, 'error');
      return false;
    }
  };

  const generateGlobalToken = async () => {
    const tokenType = tokenTypes.find((item) => item.id === globalTokenTypeId);
    if (!tokenType || !activeEnvironment) {
      setGlobalTokenStatus('Choose an environment and token type first.');
      return;
    }
    setGlobalTokenBusy(true);
    setGlobalTokenStatus('Generating token…');
    try {
      const result = record(await desktop.fetchToken({
        tokenTypeId: globalTokenTypeId,
        environmentId: activeEnvironment.environmentId || activeEnvironment.id,
        url: tokenType.url,
        method: tokenType.method || 'POST',
        headers: tokenType.headers,
        contentType: tokenType.contentType,
        body: tokenType.body,
        tokenField: tokenType.tokenField,
        auth: tokenType.auth,
        basic: tokenType.basic,
        bearer: token,
        confirmWrite: true,
        confirmInsecure: tokenType.url?.startsWith('http:')
          && ['bearer', 'basic'].includes(tokenType.auth || 'none')
          && window.confirm('This token request sends authentication over unencrypted HTTP. Continue only if you trust this exact address.'),
        acceptIncomplete: false,
      }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      if (typeof result.token !== 'string') throw new Error('The token response did not contain an access token.');
      setToken(result.token);
      setGlobalTokenStatus(`Token ready for ${activeEnvironment.name}. It will be reused for every API in this environment.`);
      notify(`Access token generated for ${activeEnvironment.name}.`, 'success');
    } catch (error) {
      setGlobalTokenStatus(errorMessage(error));
      notify(`The access token could not be generated: ${errorMessage(error)}`, 'error');
    } finally {
      setGlobalTokenBusy(false);
    }
  };

  const copyGlobalToken = async () => {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setGlobalTokenStatus(`Copied — the access token for ${activeEnvironment?.name || 'this environment'} is on your clipboard.`);
      notify('Access token copied.', 'success');
    } catch (error) {
      setGlobalTokenStatus(`Could not copy the token: ${errorMessage(error)}`);
      notify('The access token could not be copied.', 'error');
    }
  };

  const showScanDocumentationStatus = async (raw: unknown) => {
    const documentation = record(raw);
    const job = record(await desktop.getDocJob());
    setDocJob(job);
    setDocProgressVisible(documentation.status !== 'skipped' && Number(job.total || documentation.total || 0) > 0);
    if (documentation.status === 'started') {
      notify(documentation.factualFallback === true
        ? `Scan complete. Writing factual documentation for ${String(documentation.total)} APIs.`
        : `Scan complete. Writing documentation for ${String(documentation.total)} APIs.`, 'success');
    } else if (documentation.status === 'busy') {
      notify('Scan complete. Documentation is already running in the background.', 'info');
    } else if (documentation.status === 'done') {
      notify(String(documentation.reason || 'Scan complete. Documentation is up to date.'), 'success');
    } else if (documentation.status === 'skipped') {
      notify(`Scan complete. Documentation paused: ${String(documentation.reason || 'automatic generation is disabled.')}`, 'info');
    }
  };

  const saveCustomRequest = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const auth = String(form.get('auth') || 'none');
    const request = {
      name: String(form.get('name') || ''),
      method: String(form.get('method') || 'GET'),
      url: String(form.get('url') || ''),
      auth,
      query: [],
      headers: parseCustomRequestHeaders(customRequestHeaders).filter((header) =>
        auth !== 'bearer' || header.key.toLowerCase() !== 'authorization'),
      body: customRequestDraft.body,
    };
    try {
      const result = record(await desktop.saveCustomRequest({ id: customRequestId, request }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setCustomRequests(arrayOf<Record<string, unknown>>(result.requests));
      setCustomRequestEditor(false);
      setCustomRequestId('');
      notify(customRequestId ? 'Saved request updated.' : 'Request saved.', 'success');
    } catch (error) {
      notify(`Could not save custom request: ${errorMessage(error)}`, 'error');
    }
  };

  const editCustomRequest = (item: Record<string, unknown>) => {
    setCustomRequestId(String(item.id || ''));
    setCustomRequestDraft({
      name: String(item.name || ''),
      method: String(item.method || 'GET'),
      url: String(item.url || ''),
      auth: String(item.auth || 'none'),
      body: legacyRequestBody(item.body, customRequestContentType(item.headers)),
    });
    setCustomRequestHeaders(customRequestHeaderText(item.headers));
    const environmentId = activeEnvironmentId || String(environments[0]?.environmentId || environments[0]?.id || '');
    setCustomRequestEnvironmentId(environmentId);
    setCustomRequestToken(tokensByEnvironment[environmentId] || '');
    setCustomRequestTokenTypeId('');
    setCustomRequestTokenStatus('');
    setCustomRequestTestResult(null);
    setCustomRequestConfirmation('');
    setCustomRequestConfirmationRequired(false);
    setCustomRequestMode('form');
    setCustomRequestEditor(true);
  };

  const generateCustomRequestToken = async () => {
    const tokenType = tokenTypes.find((item) => item.id === customRequestTokenTypeId);
    const environment = environments.find((item) =>
      (item.environmentId || item.id) === customRequestEnvironmentId);
    if (!tokenType || !environment) {
      setCustomRequestTokenStatus('Choose an environment and token type first.');
      return;
    }
    setCustomRequestTokenBusy(true);
    setCustomRequestTokenStatus('');
    try {
      const result = record(await desktop.fetchToken({
        tokenTypeId: tokenType.id,
        environmentId: environment.environmentId || environment.id,
        url: tokenType.url,
        method: tokenType.method || 'POST',
        headers: tokenType.headers,
        contentType: tokenType.contentType,
        body: tokenType.body,
        tokenField: tokenType.tokenField,
        auth: tokenType.auth,
        basic: tokenType.basic,
        bearer: customRequestToken,
        confirmWrite: true,
        confirmInsecure: tokenType.url?.startsWith('http:')
          && ['bearer', 'basic'].includes(tokenType.auth || 'none')
          && window.confirm('This token request sends authentication over unencrypted HTTP. Continue only if you trust this exact address.'),
        acceptIncomplete: false,
      }));
      if (result.ok !== true) {
        setCustomRequestTokenStatus(arrayOf<string>(result.problems)[0] || 'The token could not be generated.');
      } else if (typeof result.token === 'string') {
        setCustomRequestToken(result.token);
        setCustomRequestTokenStatus(`Token generated successfully · ${String(result.tokenLength || result.token.length)} characters`);
      }
    } catch (error) {
      setCustomRequestTokenStatus(errorMessage(error));
    } finally {
      setCustomRequestTokenBusy(false);
    }
  };

  const testCustomRequest = async (form: HTMLFormElement) => {
    if (!form.reportValidity()) return;
    const data = new FormData(form);
    const method = String(data.get('method') || 'GET').toUpperCase();
    const rawUrl = String(data.get('url') || '').trim();
    const auth = String(data.get('auth') || 'none');
    const environment = environments.find((item) =>
      (item.environmentId || item.id) === customRequestEnvironmentId);
    if (!environment) {
      setCustomRequestTestResult({ ok: false, problems: ['Choose an enabled environment.'] });
      return;
    }
    if (auth === 'bearer' && !customRequestToken.trim()) {
      setCustomRequestTestResult({ ok: false, problems: ['Paste or generate an access token before testing.'] });
      return;
    }
    let url = rawUrl;
    try {
      url = new URL(rawUrl, `${environment.baseUrl.replace(/\/+$/, '')}/`).toString();
    } catch {
      setCustomRequestTestResult({ ok: false, problems: ['The request address is not valid.'] });
      return;
    }
    const headers: Record<string, string> = {};
    for (const header of parseCustomRequestHeaders(customRequestHeaders)) {
      if (auth === 'bearer' && header.key.toLowerCase() === 'authorization') continue;
      headers[header.key] = header.value;
    }
    const environmentName = environment.name;
    const environmentId = environment.environmentId || environment.id || '';
    setCustomRequestTestBusy(true);
    try {
      const confirmation = await desktop.confirmationRequired({ environmentName, method });
      const needsConfirmation = confirmation.required === true;
      setCustomRequestConfirmationRequired(needsConfirmation);
      if (needsConfirmation && customRequestConfirmation !== environmentName) {
        setCustomRequestTestResult({ ok: false, problems: [`Type "${environmentName}" to confirm this test request.`] });
        return;
      }
      const requestBody = customRequestDraft.body;
      const sensitive = auth === 'bearer'
        || Object.keys(headers).some((name) => /authorization|cookie|token|key|secret/i.test(name))
        || /token|password|secret|api.?key/i.test(requestBodyText(requestBody));
      const insecure = url.startsWith('http:') && sensitive
        && !window.confirm('This request sends credentials over unencrypted HTTP. Continue only if you trust this exact environment.');
      if (insecure) return;
      const result = record(await desktop.runRequest({
        method,
        url,
        headers,
        body: ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) ? requestBody : emptyRequestBody(),
        environmentId,
        environmentName,
        confirmEnvironment: needsConfirmation ? customRequestConfirmation : '',
        confirmWrite: false,
        acceptIncomplete: false,
        token: auth === 'bearer' ? customRequestToken.trim() : '',
        noAuth: auth !== 'bearer',
        operation: {
          operationId: customRequestId || `custom:${Date.now()}`,
          serviceId: 'custom-requests',
          serviceName: 'Saved requests',
          contractVersion: '',
          httpMethod: method,
          pathTemplate: new URL(url).pathname,
          summary: String(data.get('name') || 'Custom request'),
          schemaComplete: true,
        },
        confirmInsecure: true,
      }));
      setCustomRequestTestResult(result);
      const problem = resultError(result);
      const status = typeof result.status === 'number' ? `HTTP ${result.status}` : 'request';
      notify(problem || (requestResultFailed(result)
        ? `Test failed with ${status}. Edit the fields and test again.`
        : `Test completed with ${status}.`), requestResultFailed(result) ? 'error' : 'success');
    } catch (error) {
      setCustomRequestTestResult({ ok: false, problems: [`The request could not be tested: ${errorMessage(error)}`] });
    } finally {
      setCustomRequestTestBusy(false);
    }
  };

  const duplicateCustomRequest = async (item: Record<string, unknown>) => {
    try {
      const result = record(await desktop.saveCustomRequest({
        request: { ...item, name: `${String(item.name || 'Request')} copy` },
      }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setCustomRequests(arrayOf<Record<string, unknown>>(result.requests));
      notify('Saved request duplicated.', 'success');
    } catch (error) {
      notify(`Could not duplicate the request: ${errorMessage(error)}`, 'error');
    }
  };

  const deleteCustomRequest = async (item: Record<string, unknown>) => {
    try {
      const result = record(await desktop.deleteCustomRequest(String(item.id || '')));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setCustomRequests(arrayOf<Record<string, unknown>>(result.requests));
      notify('Saved request deleted.', 'success');
      return true;
    } catch (error) {
      notify(`Could not delete the request: ${errorMessage(error)}`, 'error');
      return false;
    }
  };

  const commandResults = useMemo(() => {
    const query = commandQuery.trim().toLowerCase();
    const rows = [
      ...(['Home', 'Catalog', 'Library', 'Settings'] as const).map((label) => ({ label, action: () => {
        setView(label === 'Home' ? 'home' : label === 'Catalog' ? 'catalog' : label === 'Library' ? 'collections' : 'settings');
        setCommandOpen(false);
      } })),
      ...environments.map((environment) => ({ label: `Switch environment · ${environment.name}`, action: () => {
        setActiveEnvironmentId(environment.id || environment.environmentId || '');
        setCommandOpen(false);
      } })),
      ...(snapshot?.operations || []).slice(0, 100).map((operation) => ({
        label: `${operation.httpMethod} ${operation.pathTemplate} · ${operation.serviceName}`,
        action: () => {
          setView('catalog');
          openOperation(operation);
          setCommandOpen(false);
        },
      })),
    ];
    return query ? rows.filter((row) => row.label.toLowerCase().includes(query)).slice(0, 12) : rows.slice(0, 12);
  }, [commandQuery, environments, snapshot]);

  const currentServiceName = snapshot?.services.find((service) => service.serviceId === selectedService)?.name || 'All services';
  const isFavourite = selectedOperation && library.favourites.some((favourite) =>
    sameLibraryItem(favourite, libraryItem(selectedOperation)));
  const startWorkspaceResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = workspaceWidth;
    const direction = workspaceSide === 'left' ? 1 : -1;
    const move = (moveEvent: PointerEvent) => {
      setWorkspaceWidth(Math.max(180, Math.min(420, startWidth + (moveEvent.clientX - startX) * direction)));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };

  if (loading) {
    return <main className="loading-screen" aria-live="polite"><span className="brand-mark" aria-hidden="true" /><p>Preparing your workspace…</p></main>;
  }

  return (
    <div className="app-frame">
      <FullTextPreview />
      <header className="topbar">
        <button className="brand no-drag" type="button" onClick={() => setView('home')} aria-label="Reqzen home">
          <span className="brand-mark" aria-hidden="true" /><span>Reqzen</span>
        </button>
        <div className="toolbar-search no-drag">
          <span aria-hidden="true">⌕</span>
          <input
            ref={searchRef}
            aria-label="Search APIs"
            placeholder="Search APIs, services…"
            value={search}
            onChange={(event) => { setSearch(event.target.value); setView('catalog'); }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                if (filteredOperations[0]) openOperation(filteredOperations[0]);
                else if (aiAvailable) void runAiSearch();
              }
            }}
          />
          {search.trim() && (
            <button
              className={`ai-search-chip ${aiSearchIds.length ? 'active' : ''}`}
              type="button"
              title={aiAvailable ? 'Search with the configured AI model' : 'Configure an AI model to use AI search'}
              disabled={!aiAvailable || aiSearchBusy}
              onClick={() => { void runAiSearch(); }}
            >
              {aiSearchBusy ? 'AI…' : 'AI'}
            </button>
          )}
          <button type="button" className="key-hint" onClick={() => setCommandOpen(true)} aria-label={`Open command palette (${shortcut(platform, preferences.shortcuts.command)})`}>
            {shortcut(platform, preferences.shortcuts.command)}
          </button>
        </div>
        <div className="topbar-actions no-drag">
          {environments.length > 0 && (
            <label className="environment-picker">
              <span className={`environment-dot ${activeEnvironment?.production ? 'production' : ''}`} aria-hidden="true" />
              <span className="sr-only">Active environment</span>
              <select value={activeEnvironmentId} onChange={(event) => setActiveEnvironmentId(event.target.value)}>
                {environments.map((environment) => (
                  <option key={environment.id || environment.environmentId} value={environment.id || environment.environmentId}>
                    {environment.name}{environment.production ? ' · Production' : ''}
                  </option>
                ))}
              </select>
              {activeEnvironment?.production && <span className="prod-badge">PROD</span>}
            </label>
          )}
          <button className="token-chip no-drag" type="button" aria-expanded={accessTokenOpen} aria-controls="global-access-token" onClick={() => setAccessTokenOpen((open) => !open)} title="Manage the access token shared by this workspace">
            <span aria-hidden="true">◈</span>
            <span>{token ? 'Access token ready' : 'Access token'}</span>
            <span aria-hidden="true">{accessTokenOpen ? '⌃' : '⌄'}</span>
          </button>
          <button className="icon-button" type="button" title={`Settings (${shortcut(platform, preferences.shortcuts.settings)})`} onClick={() => openSettings()}>
            <span aria-hidden="true">⚙</span><span className="sr-only">Settings</span>
          </button>
          <div className="overflow-anchor" ref={overflowRef}>
            <button className="avatar-button" type="button" title="More actions" aria-label="More actions" aria-expanded={overflowOpen} onClick={() => setOverflowOpen((open) => !open)}>•••</button>
            {overflowOpen && <div className="overflow-menu" role="menu">
              <button type="button" role="menuitem" onClick={() => { setOverflowOpen(false); setCommandOpen(true); }}>Command palette <kbd>{shortcut(platform, preferences.shortcuts.command)}</kbd></button>
              <button type="button" role="menuitem" onClick={() => { setOverflowOpen(false); void openSnapshot(); }}>Open snapshot…</button>
              {snapshot && <button type="button" role="menuitem" onClick={() => { setOverflowOpen(false); setSnapshotRemoveId(activeSnapshotId || null); }}>Remove active snapshot…</button>}
              <button type="button" role="menuitem" onClick={() => { setOverflowOpen(false); void beginLocalScan(); }}>Scan local project…</button>
              <button type="button" role="menuitem" onClick={() => { setOverflowOpen(false); setCustomRequestEditor(true); }}>New request</button>
              <div className="overflow-divider" />
              <button type="button" role="menuitem" onClick={() => { setOverflowOpen(false); openSettings(); }}>Settings</button>
            </div>}
          </div>
        </div>
      </header>
      {accessTokenOpen && (
        <section id="global-access-token" className="global-token-panel" aria-label="Global access token">
          <div className="global-token-heading"><span className="global-token-icon">◈</span><div><strong>Workspace environment & token</strong><small>Selections are reused by every API in this environment.</small></div></div>
          <label className="global-control-field">
            <span>Environment</span>
            <select value={activeEnvironmentId} onChange={(event) => {
              setActiveEnvironmentId(event.target.value);
              setGlobalTokenStatus('');
            }}>
              <option value="">Choose environment</option>
              {environments.filter((environment) => environment.enabled !== false).map((environment) => (
                <option key={environment.id || environment.environmentId} value={environment.id || environment.environmentId}>
                  {environment.name}{environment.production ? ' · Production' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="global-control-field">
            <span>Token type</span>
            <select value={globalTokenTypeId} onChange={(event) => setGlobalTokenTypeId(event.target.value)}>
              <option value="">Paste token manually</option>
              {tokenTypes.map((tokenType) => <option key={tokenType.id} value={tokenType.id}>{tokenType.name}</option>)}
            </select>
          </label>
          <label className="global-token-field">
            <span>Environment access token</span>
            <input type="password" autoComplete="off" value={token} onChange={(event) => setToken(event.target.value)} placeholder={activeEnvironment ? `Token for ${activeEnvironment.name}` : 'Choose an environment'} />
          </label>
          <Button variant="primary" onClick={() => { void generateGlobalToken(); }} disabled={globalTokenBusy || !activeEnvironment || !globalTokenTypeId}>{globalTokenBusy ? 'Generating…' : 'Generate token'}</Button>
          <Button onClick={() => { void copyGlobalToken(); }} disabled={!token}>{globalTokenStatus.startsWith('Copied') ? 'Copied' : 'Copy token'}</Button>
          <Button onClick={() => setToken('')} disabled={!token}>Clear</Button>
          <button className="icon-button" type="button" aria-label="Collapse global access token" onClick={() => setAccessTokenOpen(false)}>⌃</button>
          {globalTokenStatus && <div className={globalTokenStatus.toLowerCase().includes('ready for') || globalTokenStatus.startsWith('Copied') ? 'global-token-status success' : 'global-token-status'} role="status"><span>{globalTokenStatus}</span><button type="button" aria-label="Dismiss token status" onClick={() => setGlobalTokenStatus('')}>×</button></div>}
        </section>
      )}

      <div className={`workspace workspace-${workspaceSide} ${workspaceCollapsed ? 'workspace-collapsed' : ''}`} style={{ '--workspace-width': `${workspaceWidth}px` } as CSSProperties}>
        {view !== 'home' && (
          <aside className="sidebar" aria-label="Main navigation">
            <div className="sidebar-group">
              <p className="sidebar-label"><span>Workspace</span><span className="sidebar-controls"><button type="button" aria-label={`Move workspace to ${workspaceSide === 'left' ? 'right' : 'left'}`} onClick={() => setWorkspaceSide((side) => side === 'left' ? 'right' : 'left')}>⇄</button><button type="button" aria-label="Collapse workspace" onClick={() => setWorkspaceCollapsed(true)}>‹</button></span></p>
              <NavButton active={false} onClick={() => setView('home')} icon="⌂">Home</NavButton>
              <NavButton active={view === 'catalog'} onClick={() => setView('catalog')} icon="◫">Catalog</NavButton>
              <NavButton active={view === 'collections'} onClick={() => { setLibraryTab('collections'); setView('collections'); }} icon="▤">Library</NavButton>
            </div>
            <div className="sidebar-group snapshot-group">
              <p className="sidebar-label">Sources <span>{workspaceSnapshots.length}</span></p>
              {workspaceSnapshots.map((item) => (
                <div className={`snapshot-source ${item.id === activeSnapshotId ? 'active' : ''}`} key={item.id}>
                  <button type="button" className="snapshot-source-main" onClick={() => { void selectSnapshot(item.id); }} title={item.name}>
                    <span className="service-bullet">◫</span><span><strong>{item.name}</strong><small>{item.operationCount} APIs</small></span>
                  </button>
                  <button type="button" className="snapshot-source-remove" aria-label={`Remove ${item.name}`} onClick={() => setSnapshotRemoveId(item.id)}>×</button>
                </div>
              ))}
              <button type="button" className="sidebar-add-source" onClick={() => { void openSnapshot(); }}>＋ Add snapshot</button>
              {workspaceSnapshots.length > 1 && <button type="button" className="sidebar-add-source" onClick={() => setSnapshotMergeOpen(true)}>⇄ Merge snapshots</button>}
            </div>
            <div className="sidebar-group">
              <p className="sidebar-label">
                <button type="button" className="sidebar-section-toggle" aria-expanded={!preferences.sidebar.favouritesCollapsed} onClick={() => { void savePreference({ sidebar: { ...preferences.sidebar, favouritesCollapsed: !preferences.sidebar.favouritesCollapsed } }); }}>
                  <span>{preferences.sidebar.favouritesCollapsed ? '›' : '⌄'}</span> Favorite APIs
                </button>
                {library.favourites.length > 0 && <button type="button" onClick={() => { setLibraryTab('favorites'); setView('collections'); }}>View all</button>}
              </p>
              {!preferences.sidebar.favouritesCollapsed && (library.favourites.length ? library.favourites.slice(0, 5).map((item) => {
                const operation = snapshot?.operations.find((row) => row.operationId === item.operationId);
                return (
                  <div className="sidebar-favourite-row" key={`${item.serviceName}-${item.httpMethod}-${item.pathTemplate}`}>
                    <button className="sidebar-favourite" type="button" onClick={() => operation && openOperation(operation)}>
                      <MethodBadge method={item.httpMethod} /><span>{item.pathTemplate}</span>
                    </button>
                    <button className="sidebar-favourite-remove" type="button" aria-label={`Remove ${item.pathTemplate} from Favorites`} title="Remove from Favorites" onClick={() => { void removeFavouriteItem(item); }}>×</button>
                  </div>
                );
              }) : <p className="sidebar-empty">Favorite APIs to keep them close.</p>)}
            </div>
            <div className="sidebar-group sidebar-recent-group">
              <p className="sidebar-label">
                <button type="button" className="sidebar-section-toggle" aria-expanded={!preferences.sidebar.recentCollapsed} onClick={() => { void savePreference({ sidebar: { ...preferences.sidebar, recentCollapsed: !preferences.sidebar.recentCollapsed } }); }}>
                  <span>{preferences.sidebar.recentCollapsed ? '›' : '⌄'}</span> Recent APIs
                </button>
                {recentApis.length > 0 && <button type="button" onClick={() => { setLibraryTab('recent'); setView('collections'); }}>View all</button>}
              </p>
              {!preferences.sidebar.recentCollapsed && (recentApis.length ? recentApis.slice(0, 5).map((item) => (
                <div className="sidebar-favourite-row" key={item.key}>
                  <button className="sidebar-favourite" type="button" disabled={!item.available} onClick={() => { void openRecentApi(item); }} title={`${item.snapshotName} · ${item.status === null ? item.outcome : `HTTP ${item.status}`}`}>
                    <MethodBadge method={item.operation.method} /><span>{item.operation.path}</span>
                  </button>
                  <button className="sidebar-favourite-remove" type="button" aria-label={`Remove ${item.operation.path} from Recent APIs`} onClick={() => { void hideRecentApi(item.key); }}>×</button>
                </div>
              )) : <p className="sidebar-empty">Executed APIs will appear here.</p>)}
            </div>
            <div className="sidebar-bottom">
              <NavButton active={view === 'settings'} onClick={() => openSettings()} icon="⚙">Settings</NavButton>
              <button className="sidebar-help" type="button" onClick={() => setShortcutsOpen(true)}>
                <span className="help-dot">?</span> Keyboard shortcuts
              </button>
            </div>
          </aside>
        )}
        {view !== 'home' && workspaceCollapsed && <button className="workspace-expand" type="button" aria-label="Expand workspace" onClick={() => setWorkspaceCollapsed(false)}>›</button>}
        {view !== 'home' && !workspaceCollapsed && <div className="panel-resizer workspace-resizer" role="separator" aria-label="Resize workspace" aria-orientation="vertical" onPointerDown={startWorkspaceResize} />}

        <main className={`main-content ${view === 'home' ? 'main-home' : ''}`}>
          {view === 'home' && (
            <Welcome
              busy={busy}
              onOpenSnapshot={() => { void openSnapshot(); }}
              onLocalScan={() => { void beginLocalScan(); }}
              onGithubScan={openGithubScan}
              onNewRequest={() => setCustomRequestEditor(true)}
              onSettings={() => openSettings()}
              onContinue={() => setView('catalog')}
              recentName={snapshotName}
              hasSnapshot={!!snapshot}
            />
          )}
          {view === 'catalog' && snapshot && (
            <Catalog
              operations={filteredOperations}
              services={snapshot.services}
              selectedService={selectedService}
              serviceName={currentServiceName}
              onSelectService={setSelectedService}
              onOpenOperation={openOperation}
              onHideOperation={(operation) => { void hideOperation(operation); }}
              onNewRequest={() => setCustomRequestEditor(true)}
              apiFields={apiFieldsFor(snapshot)}
              onReorderFields={(fields) => {
                const definitions = fields.filter((field) => field.kind === 'custom').map((field) => ({
                  key: field.key,
                  label: field.label,
                  visible: field.visible,
                }));
                return saveCustomFields(definitions, fields);
              }}
              onConfigureFields={() => setCustomFieldEditorOpen(true)}
              onExportSnapshot={() => setShareSnapshotOpen(true)}
              snapshotName={snapshotName}
              aiIds={aiSearchIds}
              aiMessage={aiSearchMessage}
              aiSearching={aiSearchBusy}
              search={search}
              onSearch={setSearch}
              onAiSearch={() => {
                if (filteredOperations[0]) openOperation(filteredOperations[0]);
                else if (aiAvailable && record(docsSettings.aiFeatures).search === true) void runAiSearch();
              }}
              columnWidths={preferences.columnWidths}
              onColumnWidths={(widths) => { void savePreference({ columnWidths: widths }); }}
            />
          )}
          {view === 'catalog' && !snapshot && (
            <div className="empty-panel">
              <span className="empty-icon">⌕</span><h1>Your API catalog starts here</h1>
              <p>Scan a project or open a snapshot to explore and prepare API requests.</p>
              <div className="button-row"><Button variant="primary" onClick={() => { void beginLocalScan(); }}>Scan local project</Button><Button onClick={() => { void openSnapshot(); }}>Open snapshot</Button></div>
            </div>
          )}
          {view === 'collections' && (
            <Collections
              library={library}
              activeTab={libraryTab}
              onTab={setLibraryTab}
              customRequests={customRequests}
              operations={snapshot?.operations || []}
              recentApis={recentApis}
              onOpenRecent={(item) => { void openRecentApi(item); }}
              onHideRecent={(key) => { void hideRecentApi(key); }}
              onClearRecent={async () => {
                const result = record(await desktop.clearRecentApis());
                const problem = resultError(result);
                if (problem) throw new Error(problem);
                setRecentApis([]);
                notify('Recent API history cleared. Per-API history was not changed.', 'success');
              }}
              onCreate={() => setCollectionEditor('')}
              onNewRequest={() => setCustomRequestEditor(true)}
              onOpen={openOperation}
              onNotify={notify}
              onBrowseCatalog={() => setView('catalog')}
              onImportedLibrary={(imported) => setLibrary(imported)}
              onEditSavedRequest={editCustomRequest}
              onDuplicateSavedRequest={(item) => { void duplicateCustomRequest(item); }}
              onDeleteSavedRequest={deleteCustomRequest}
              onRemoveFavourite={(item) => { void removeFavouriteItem(item); }}
              onRemoveCollectionItem={(collectionId, item) => { void removeCollectionItem(collectionId, item); }}
              onDeleteCollection={deleteCollection}
              onUnhideApi={(item) => { void unhideApi(item); }}
            />
          )}
          {view === 'settings' && (
            <Settings
              section={settingsSection}
              onSection={setSettingsSection}
              preferences={preferences}
              onPreferences={savePreference}
              services={snapshot?.services || []}
              incompleteOperations={snapshot?.operations.filter((operation) => operation.schemaComplete === false) || []}
              environments={environments}
              variables={variables}
              confirmations={confirmations}
              onAddEnvironment={() => setEnvironmentEditor({ name: '', baseUrl: '', enabled: true })}
              onEditEnvironment={setEnvironmentEditor}
              onDeleteEnvironment={(environment) => { void deleteEnvironment(environment); }}
              onReorderEnvironments={async (ids) => {
                const result = record(await desktop.saveEnvironmentOrder(ids));
                const problem = resultError(result);
                if (problem) throw new Error(problem);
                const positions = new Map(ids.map((id, index) => [id, index]));
                setEnvironments((current) => current.slice().sort((left, right) =>
                  (positions.get(left.id || left.environmentId || '') ?? 9999)
                  - (positions.get(right.id || right.environmentId || '') ?? 9999)));
                notify('Environment order saved.', 'success');
              }}
              onAddVariable={() => setVariableEditor({ id: '', name: '', value: '', byEnvironment: {} })}
              onEditVariable={setVariableEditor}
              onDeleteVariable={(variable) => { void deleteVariable(variable); }}
              onConfirmation={(id, method, checked) => { void changeConfirmation(id, method, checked); }}
              docsSettings={docsSettings}
              aiKey={aiKey}
              onAiKey={setAiKey}
              aiStatus={aiStatus}
              onSaveAi={(event) => { void saveAiSettings(event); }}
              onTestAi={() => { void testAiConnection(); }}
              tokenTypes={tokenTypes}
              onAddToken={() => setTokenEditor({ id: '', name: '', mode: 'request', url: '', method: 'POST', auth: 'none', tokenField: 'access_token' })}
              onEditToken={setTokenEditor}
              onDeleteToken={(token) => { void deleteTokenType(token); }}
              scanRulesText={scanRulesText}
              onScanRulesText={setScanRulesText}
              onSaveScanRules={() => { void saveScanRules(); }}
              onResetScanRules={(presetId) => { void resetScanRules(presetId); }}
              docJob={docJob}
              documentationMode={documentationMode}
              onDocumentationMode={setDocumentationMode}
              keptClones={keptClones}
              onDeleteClone={async (clone) => {
                try {
                  const result = record(await desktop.deleteKeptClone({ path: clone }));
                  if (result.ok !== true) throw new Error(arrayOf<string>(result.problems).join(' ') || 'Could not delete the clone.');
                  setKeptClones((current) => current.filter((path) => path !== clone));
                  notify('Cloned project removed.', 'success');
                } catch (error) {
                  notify(errorMessage(error), 'error');
                }
              }}
              onScanClone={async (clone) => {
                setBusy(true);
                try {
                  const result = record(await desktop.scanGitHub({
                    mode: 'folder',
                    sources: [{ repo: clone, service: 'Kept clone' }],
                    splitProjects: true,
                    generateDocs: docsSettings.generateAfterScan !== false,
                    refresh: true,
                  }));
                  const problem = resultError(result);
                  if (problem) throw new Error(problem);
                  if (typeof result.text !== 'string') throw new Error('The scan did not return a catalogue.');
                  applySnapshot(result.text, `Kept clone scan: ${clone}`);
                  await refreshWorkspaceSnapshots();
                  await showScanDocumentationStatus(result.documentation);
                } catch (error) {
                  notify(errorMessage(error), 'error');
                } finally {
                  setBusy(false);
                }
              }}
              onStopDocs={() => { void stopDocumentation(); }}
              onGenerateDocs={() => {
                void generateDocumentation(snapshot?.operations || []);
              }}
              hasSnapshot={!!snapshot}
              onCopyExternalPrompt={(kind) => { void copyExternalPrompt(kind); }}
              onExportExternalCatalog={() => setShareSnapshotOpen(true)}
              onImportExternalSnapshot={() => { void openSnapshot(); }}
              busy={busy}
            />
          )}
        </main>
      </div>

      {docProgressVisible && docJob.state !== 'idle' && Number(docJob.total || 0) > 0 && (
        <aside className={`documentation-live-notice documentation-live-${String(docJob.state)}`} aria-live="polite">
          <span className="documentation-live-icon" aria-hidden="true">▤</span>
          <div className="documentation-live-copy">
            <div><strong>{docJob.state === 'running' ? 'Generating documentation' : docJob.state === 'done' ? 'Documentation complete' : docJob.state === 'failed' ? 'Documentation failed' : 'Documentation stopped'}</strong><span>{Number(docJob.done || 0)} / {Number(docJob.total || 0)}</span></div>
            <div className="documentation-live-track" role="progressbar" aria-label="Documentation generation progress" aria-valuemin={0} aria-valuemax={Number(docJob.total || 0)} aria-valuenow={Number(docJob.done || 0)}>
              <span style={{ width: `${Math.min(100, (Number(docJob.done || 0) / Number(docJob.total || 1)) * 100)}%` }} />
            </div>
            <small>{String(docJob.reason || (docJob.state === 'running' ? 'Descriptions are being generated in the background.' : 'Open documentation settings to review the result.'))}</small>
          </div>
          <button type="button" className="text-button" onClick={() => openSettings('documentation')}>View</button>
          {docJob.state === 'running' && <button type="button" className="text-button" onClick={() => { void stopDocumentation(); }}>Stop</button>}
          <button type="button" className="icon-button" aria-label="Dismiss documentation progress" onClick={() => setDocProgressVisible(false)}>×</button>
        </aside>
      )}

      <footer className="statusbar">
        <div><span className="status-dot" /> Local-first workspace</div>
        <div>{snapshot ? `${snapshot.operations.length} APIs · ${snapshot.services.length} services` : 'No catalog loaded'}</div>
        {docJob.state === 'running' && (
          <button className="statusbar-doc-progress" type="button" onClick={() => openSettings('documentation')}>
            <span className="status-dot running" />
            <span>Documentation {String(docJob.done || 0)} / {String(docJob.total || 0)}</span>
            <span className="doc-progress-track" role="progressbar" aria-label="Documentation progress" aria-valuemin={0} aria-valuemax={Number(docJob.total || 0)} aria-valuenow={Number(docJob.done || 0)}>
              <span style={{ width: `${Number(docJob.total || 0) > 0 ? (Number(docJob.done || 0) / Number(docJob.total || 0)) * 100 : 0}%` }} />
            </span>
          </button>
        )}
        <div className="status-shortcut">{shortcut(platform, preferences.shortcuts.command)} Command palette</div>
      </footer>

      {selectedOperation && (
        <RequestDialog
          operation={selectedOperation}
          workspaceId={activeSnapshotId}
          tokenTypes={tokenTypes}
          environments={environments}
          activeEnvironmentId={requestEnvironmentId}
          onEnvironment={(id) => {
            setRequestEnvironmentId(id);
            const environment = environments.find((item) => (item.id || item.environmentId) === id);
            const key = environment?.environmentId || environment?.id || id;
            setRequestToken(tokensByEnvironment[key] || '');
          }}
          token={requestToken}
          onToken={setRequestToken}
          useAccessToken={requestUseAccessToken}
          onUseAccessToken={setRequestUseAccessToken}
          values={requestValues}
          onValues={setRequestValues}
          requestDocument={requestDocument}
          onRequestDocument={(document) => {
            setRequestDocument(document);
            setRequestValues((current) => updateRequestValuesFromDocument(
              current,
              requestDocument,
              document,
              requestBuilderParameters(selectedOperation, preferences.showHeaderParameters).map((parameter) => parameter.name),
            ));
          }}
          onApplyRequestDocument={() => { void applyRequestDocument(); }}
          requestPlanningBusy={requestPlanningBusy}
          headers={requestHeaders}
          onHeaders={setRequestHeaders}
          body={requestBody}
          onBody={setRequestBody}
          showHeaderParameters={preferences.showHeaderParameters}
          response={response}
          onVariablesSaved={setVariables}
          onNotify={notify}
          sendShortcut={shortcut(platform, preferences.shortcuts.send)}
          busy={busy}
          isFavourite={!!isFavourite}
          collections={library.collections}
          onFavourite={() => { void toggleFavourite(selectedOperation); }}
          onHide={() => { void hideOperation(selectedOperation); }}
          onAddToCollection={(id) => { void addToCollection(id, selectedOperation); }}
          onSend={() => { void sendSelectedRequest(); }}
          documentationBusy={docJob.state === 'running'}
          onDocument={() => { void generateDocumentation([selectedOperation]); }}
          customFields={snapshot?.customFieldDefinitions || []}
          onSaveCustomFields={(values) => saveCustomFields(
            snapshot?.customFieldDefinitions || [],
            snapshot ? apiFieldsFor(snapshot) : [],
            { id: selectedOperation.operationId, values },
          )}
          onClose={() => setSelectedOperation(null)}
        />
      )}

      {shareSnapshotOpen && snapshot && <ShareSnapshotDialog services={snapshot.services} environments={environments} tokenTypes={tokenTypes} variables={variables} defaultEnvironmentId={activeEnvironmentId} onExport={exportSnapshot} onClose={() => setShareSnapshotOpen(false)} />}
      {snapshotMergeOpen && (
        <SnapshotMergeDialog
          snapshots={workspaceSnapshots}
          initialDestinationId={activeSnapshotId}
          onClose={() => setSnapshotMergeOpen(false)}
          onMerged={async (destinationId) => {
            await refreshWorkspaceSnapshots();
            if (destinationId === activeSnapshotId) await selectSnapshot(destinationId);
            setSnapshotMergeOpen(false);
            notify('Snapshots merged. Review the destination catalog before sending requests.', 'success');
          }}
        />
      )}
      {customFieldEditorOpen && snapshot && (
        <CustomFieldDialog
          initial={apiFieldsFor(snapshot)}
          onSave={(definitions, fields) => saveCustomFields(definitions, fields)}
          onClose={() => setCustomFieldEditorOpen(false)}
        />
      )}

      {environmentEditor && (
        <Dialog
          title={environmentEditor.id ? 'Edit environment' : 'Add environment'}
          detail="Requests are checked against enabled environments before they are sent."
          onClose={() => setEnvironmentEditor(null)}
        >
          <form className="dialog-form" onSubmit={(event) => { void saveEnvironment(event); }}>
            <Field label="Environment name"><input name="name" autoFocus defaultValue={environmentEditor.name} required maxLength={80} placeholder="Development" /></Field>
            <Field label="Base address"><input name="baseUrl" defaultValue={environmentEditor.baseUrl} required placeholder="https://api.example.com" /></Field>
            <label className="check-row"><input type="checkbox" name="production" defaultChecked={environmentEditor.production} /> <span><strong>Production environment</strong><small>Write requests will ask for an additional typed confirmation.</small></span></label>
            <label className="check-row"><input type="checkbox" name="enabled" defaultChecked={environmentEditor.enabled !== false} /> <span><strong>Enabled</strong><small>Requests are restricted to this exact configured HTTP or HTTPS origin.</small></span></label>
            <div className="dialog-actions"><Button type="button" onClick={() => setEnvironmentEditor(null)}>Cancel</Button><Button variant="primary" type="submit">Save environment</Button></div>
          </form>
        </Dialog>
      )}

      {variableEditor && (
        <Dialog title={variableEditor.id ? 'Edit variable' : 'Add variable'} detail="Values stay on this computer and can be used in request paths, headers, and bodies." onClose={() => setVariableEditor(null)}>
          <form className="dialog-form" onSubmit={(event) => { void saveVariable(event); }}>
            <Field label="Variable name"><input name="name" autoFocus defaultValue={variableEditor.name} required placeholder="parameterId" /></Field>
            <Field label="Shared value"><input name="value" defaultValue={variableEditor.value} placeholder="Value used unless an environment value overrides it" /></Field>
            <div className="dialog-actions"><Button type="button" onClick={() => setVariableEditor(null)}>Cancel</Button><Button variant="primary" type="submit">Save variable</Button></div>
          </form>
        </Dialog>
      )}

      {localProjects && (
        <Dialog title="Choose projects to scan" detail="Choose one or more projects found below the parent folder. Only source files are read locally." onClose={() => setLocalProjects(null)} className="wide-dialog">
          <div className="project-selection-toolbar">
            <span>{localProjectSelection.length} of {localProjects.length} selected</span>
            <button type="button" className="text-button" onClick={() => setLocalProjectSelection(localProjects.map((project) => `${project.path}-${project.name}`))}>Select all</button>
            <button type="button" className="text-button" onClick={() => setLocalProjectSelection([])}>Clear</button>
          </div>
          <div className="project-list">
            {localProjects.map((project) => {
              const key = `${project.path}-${project.name}`;
              return (
                <label className="project-row project-select-row" key={key}>
                  <input type="checkbox" checked={localProjectSelection.includes(key)} onChange={(event) => setLocalProjectSelection((current) => event.target.checked ? [...current, key] : current.filter((id) => id !== key))} />
                  <span className="project-icon">▱</span>
                  <div><strong>{project.name}</strong><small>{project.manifest || project.frameworks?.join(' · ') || project.path}</small></div>
                  <span className="project-count">{project.languages?.join(', ') || ''}{project.operations ? ` · ${project.operations} APIs` : ''}</span>
                </label>
              );
            })}
          </div>
          <div className="dialog-actions"><Button onClick={() => setLocalProjects(null)}>Cancel</Button><Button variant="primary" disabled={busy || localProjectSelection.length === 0} onClick={() => { void scanLocalProjects(localProjects.filter((project) => localProjectSelection.includes(`${project.path}-${project.name}`))); }}>Scan {localProjectSelection.length} {localProjectSelection.length === 1 ? 'project' : 'projects'}</Button></div>
        </Dialog>
      )}

      {githubProjectState && (
        <Dialog title="Scan from GitHub" detail="Inspect the repository first, then choose which detected projects to scan." onClose={() => setGithubProjectState(null)} className="wide-dialog">
          <form className="dialog-form" onSubmit={(event) => { void findGithubProjects(event); }}>
            <Field label="Repository"><input autoFocus value={githubProjectState.repo} onChange={(event) => setGithubProjectState({ ...githubProjectState, repo: event.target.value })} placeholder="owner/repository" required /></Field>
            <Field label="Folder inside repository (optional)"><input value={githubProjectState.path} onChange={(event) => setGithubProjectState({ ...githubProjectState, path: event.target.value })} placeholder="services/catalog" /></Field>
            <div className="form-grid">
              <Field label="Branch or tag (optional)"><input value={githubProjectState.branch} onChange={(event) => setGithubProjectState({ ...githubProjectState, branch: event.target.value })} placeholder="main" /></Field>
              <Field label="Personal access token"><input type="password" autoComplete="off" value={githubProjectState.token} onChange={(event) => setGithubProjectState({ ...githubProjectState, token: event.target.value })} placeholder="Private repos and API access" /></Field>
            </div>
            <Field label="Scan method"><select value={githubProjectState.mode} onChange={(event) => setGithubProjectState({ ...githubProjectState, mode: event.target.value as 'clone' | 'api' })}><option value="clone">Clone branch locally, then scan</option><option value="api">Scan remotely with GitHub API</option></select></Field>
            {githubProjectState.mode === 'clone' && (
              <label className="check-row"><input type="checkbox" checked={githubProjectState.keepClone} onChange={(event) => setGithubProjectState({ ...githubProjectState, keepClone: event.target.checked })} /><span><strong>Keep the cloned project</strong><small>Keep a local copy after scanning. Copies can be removed later from Scan rules / Kept clones.</small></span></label>
            )}
            <label className="check-row"><input type="checkbox" checked={githubProjectState.generateDocs} onChange={(event) => setGithubProjectState({ ...githubProjectState, generateDocs: event.target.checked })} /><span><strong>Generate documentation after scan</strong><small>Writes descriptions automatically using the configured AI provider.</small></span></label>
            <label className="check-row"><input type="checkbox" checked={scanRefresh} onChange={(event) => setScanRefresh(event.target.checked)} /><span><strong>Refresh this scan</strong><small>Ignore the cached catalog and inspect the repository again.</small></span></label>
            <div className="dialog-actions"><Button type="button" onClick={() => setGithubProjectState(null)}>Cancel</Button><Button variant="primary" type="submit" disabled={busy}>{busy ? 'Inspecting…' : 'Find projects'}</Button></div>
          </form>
          {githubProjectState.projects.length > 0 && (
            <>
              <div className="project-list">
                {githubProjectState.projects.map((project) => <ProjectRow key={`${project.path}-${project.name}`} project={project} />)}
              </div>
              <div className="dialog-actions"><Button variant="primary" disabled={busy} onClick={() => { void scanGithubProjects(githubProjectState.projects); }}>Scan {githubProjectState.projects.length} {githubProjectState.projects.length === 1 ? 'project' : 'projects'}</Button></div>
            </>
          )}
        </Dialog>
      )}

      {tokenEditor && (
        <TokenTypeDialog
          initial={tokenEditor}
          onSave={saveTokenType}
          onClose={() => setTokenEditor(null)}
        />
      )}

      {confirmationPrompt && (
        <Dialog
          title={confirmationPrompt.insecure ? 'Confirm unencrypted request' : confirmationPrompt.required ? 'Confirm this request' : 'Incomplete API contract'}
          detail={confirmationPrompt.insecure
            ? 'This HTTP request may contain credentials or sensitive data. Confirm only if you trust the exact destination.'
            : confirmationPrompt.required
            ? 'This environment or request method requires deliberate confirmation before it can be sent.'
            : 'Some contract details are missing. Review the request and confirm to continue.'}
          onClose={() => { setConfirmationPrompt(null); setConfirmText(''); }}
        >
          <div className="confirm-callout">
            <MethodBadge method={confirmationPrompt.operation.httpMethod} />
            <code>{confirmationPrompt.url}</code>
          </div>
          {confirmationPrompt.required && (
            <Field label={`Type “${confirmationPrompt.environmentName}” to confirm`}>
              <input autoFocus value={confirmText} onChange={(event) => setConfirmText(event.target.value)} />
            </Field>
          )}
          {!confirmationPrompt.required && <p className="body-copy">The request will not be sent unless you explicitly confirm below.</p>}
          <div className="dialog-actions">
            <Button onClick={() => setConfirmationPrompt(null)}>Cancel</Button>
            <Button
              variant="primary"
              disabled={confirmationPrompt.required && confirmText !== confirmationPrompt.environmentName}
              onClick={() => {
                const prompt = confirmationPrompt;
                setConfirmationPrompt(null);
                void runOperation(prompt.operation, prompt.url, prompt.headers, prompt.body, prompt.environmentId,
                  prompt.environmentName, prompt.required ? confirmText : '', prompt.acceptIncomplete,
                  prompt.token, prompt.useAccessToken, prompt.insecure, prompt.executionDraft);
                setConfirmText('');
              }}
            >{confirmationPrompt.insecure ? 'Send over HTTP' : 'Review and send'}</Button>
          </div>
        </Dialog>
      )}

      {collectionEditor !== null && (
        <Dialog title="New collection" detail="Keep related APIs together for a repeatable workflow." onClose={() => setCollectionEditor(null)}>
          <form className="dialog-form" onSubmit={(event) => { void createCollection(event); }}>
            <Field label="Collection name"><input autoFocus value={collectionEditor || ''} onChange={(event) => setCollectionEditor(event.target.value)} placeholder="Release checks" maxLength={80} /></Field>
            <div className="dialog-actions"><Button type="button" onClick={() => setCollectionEditor(null)}>Cancel</Button><Button variant="primary" type="submit">Create collection</Button></div>
          </form>
        </Dialog>
      )}

      {customRequestEditor && (
        <Dialog title={customRequestId ? 'Edit saved request' : 'New request'} detail="Build, test, and revise the request before saving. Access tokens are used for this test but are not stored with the request." onClose={() => { setCustomRequestEditor(false); setCustomRequestId(''); }} className="wide-dialog">
          <div className="segmented-control custom-request-mode" role="group" aria-label="Request creation mode">
            <button type="button" className={customRequestMode === 'form' ? 'selected' : ''} aria-pressed={customRequestMode === 'form'} onClick={() => setCustomRequestMode('form')}>Enter details</button>
            <button type="button" className={customRequestMode === 'curl' ? 'selected' : ''} aria-pressed={customRequestMode === 'curl'} onClick={() => setCustomRequestMode('curl')}>Paste curl</button>
          </div>
          {customRequestMode === 'curl' && (
            <div className="curl-import">
              <Field label="Curl command" hint="Paste a curl command to populate the method, address, headers, and request body.">
                <textarea rows={8} value={curlCommand} onChange={(event) => setCurlCommand(event.target.value)} placeholder={"curl -X POST 'https://api.example.com/v1/items' \\\n  -H 'Authorization: Bearer token' \\\n  -H 'Content-Type: application/json' \\\n  -d '{\"limit\":20}'"} />
              </Field>
              <div className="dialog-actions">
                <Button type="button" onClick={() => setCurlCommand('')}>Clear</Button>
                <Button variant="primary" type="button" disabled={!curlCommand.trim()} onClick={() => {
                  const parsed = parseCurlCommand(curlCommand);
                  if (!parsed.url) {
                    notify('Paste a curl command containing an HTTP or HTTPS address.', 'error');
                    return;
                  }
                  setCustomRequestMode('form');
                  setCurlCommand('');
                  setCustomRequestDraft({
                    name: parsed.name,
                    method: parsed.method,
                    url: parsed.url,
                    auth: parsed.auth,
                    body: parsed.body,
                  });
                  setCustomRequestHeaders(parsed.headers);
                  if (parsed.token) setCustomRequestToken(parsed.token);
                  const matchingEnvironment = environments.find((environment) => {
                    try {
                      return new URL(environment.baseUrl).origin === new URL(parsed.url).origin;
                    } catch {
                      return false;
                    }
                  });
                  if (matchingEnvironment) {
                    const environmentId = matchingEnvironment.environmentId || matchingEnvironment.id || '';
                    setCustomRequestEnvironmentId(environmentId);
                    if (!parsed.token) setCustomRequestToken(tokensByEnvironment[environmentId] || '');
                  }
                  setCustomRequestTestResult(null);
                }}>Populate request</Button>
              </div>
            </div>
          )}
          {customRequestMode === 'form' && (
          <form className="dialog-form custom-request-form" onSubmit={(event) => { void saveCustomRequest(event); }}>
            <Field label="Request name"><input name="name" autoFocus required defaultValue={customRequestDraft.name} placeholder="Example request" /></Field>
            <div className="form-grid">
              <Field label="Method"><select name="method" value={customRequestDraft.method} onChange={(event) => {
                const method = event.target.value;
                setCustomRequestDraft((current) => ({
                  ...current,
                  method,
                  body: ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && current.body.mode === 'none'
                    ? { ...emptyRequestBody('raw', 'application/json'), value: current.body.value }
                    : ['GET', 'HEAD'].includes(method) ? emptyRequestBody() : current.body,
                }));
              }}>{methods.map((method) => <option key={method}>{method}</option>)}</select></Field>
              <Field label="Address"><input name="url" required defaultValue={customRequestDraft.url} placeholder="/v1/items or https://api.example.com/v1/items" /></Field>
            </div>
            <Field label="Environment" required><select value={customRequestEnvironmentId} onChange={(event) => {
              setCustomRequestEnvironmentId(event.target.value);
              setCustomRequestToken(tokensByEnvironment[event.target.value] || '');
              setCustomRequestConfirmation('');
              setCustomRequestConfirmationRequired(false);
              setCustomRequestTokenStatus('');
            }} required>
              <option value="">Choose an environment</option>
              {environments.filter((environment) => environment.enabled !== false).map((environment) => (
                <option key={environment.environmentId || environment.id} value={environment.environmentId || environment.id}>{environment.name}{environment.production ? ' · Production' : ''}</option>
              ))}
            </select></Field>
            <div className="token-generator">
              <div className="token-generator-head"><strong>Authentication</strong><small>Paste a token or generate one here. Tokens are never saved in the reusable request.</small></div>
              <Field label="Authentication type"><select name="auth" value={customRequestDraft.auth} onChange={(event) => {
                setCustomRequestDraft((current) => ({ ...current, auth: event.target.value }));
                setCustomRequestTestResult(null);
              }}><option value="none">No access token</option><option value="bearer">Access token (Bearer)</option></select></Field>
              {customRequestDraft.auth === 'bearer' && <>
                <div className="token-generator-controls custom-token-controls">
                  <select aria-label="Token type" value={customRequestTokenTypeId} onChange={(event) => setCustomRequestTokenTypeId(event.target.value)}>
                    <option value="">Choose token type</option>
                    {tokenTypes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select>
                  <Button type="button" onClick={() => { void generateCustomRequestToken(); }} disabled={!customRequestTokenTypeId || !customRequestEnvironmentId || customRequestTokenBusy}>{customRequestTokenBusy ? 'Generating…' : 'Generate token'}</Button>
                </div>
                <div className="token-input-row">
                  <input
                    type="password"
                    aria-label="Access token"
                    spellCheck={false}
                    value={customRequestToken}
                    onChange={(event) => { setCustomRequestToken(event.target.value); setCustomRequestTestResult(null); }}
                    autoComplete="off"
                    required
                    placeholder="Paste or generate an access token"
                  />
                </div>
              </>}
              {customRequestTokenStatus && <small className={customRequestTokenStatus.toLowerCase().includes('successfully') ? 'token-status success' : 'token-status'}>{customRequestTokenStatus}</small>}
            </div>
            <Field label="Additional headers" hint="One header per line, in Name: value format. Bearer Authorization is supplied from the token field.">
              <textarea rows={3} value={customRequestHeaders} onChange={(event) => { setCustomRequestHeaders(event.target.value); setCustomRequestTestResult(null); }} placeholder="Accept: application/json" />
            </Field>
            <RequestBodyEditor
              method={customRequestDraft.method}
              body={customRequestDraft.body}
              onChange={(body) => setCustomRequestDraft((current) => ({ ...current, body }))}
              headers={customRequestHeaders}
              onError={(message) => notify(message, 'error')}
              compact
            />
            {customRequestConfirmationRequired && (
              <Field label={`Type “${environments.find((item) => (item.environmentId || item.id) === customRequestEnvironmentId)?.name || ''}” to confirm the test`}>
                <input value={customRequestConfirmation} onChange={(event) => setCustomRequestConfirmation(event.target.value)} />
              </Field>
            )}
            {customRequestTestResult && (
              <div className={`custom-request-test-result ${requestResultFailed(customRequestTestResult) ? 'failed' : 'succeeded'}`} aria-live="polite">
                <div>
                  <strong>{typeof customRequestTestResult.status === 'number' ? `HTTP ${customRequestTestResult.status}` : resultError(customRequestTestResult) ? 'Request failed' : 'Response'}</strong>
                  {typeof customRequestTestResult.durationMs === 'number' && <span>{Math.round(Number(customRequestTestResult.durationMs))} ms</span>}
                </div>
                <pre>{resultError(customRequestTestResult) || (typeof customRequestTestResult.body === 'string' ? customRequestTestResult.body : JSON.stringify(customRequestTestResult.body ?? '', null, 2))}</pre>
              </div>
            )}
            <div className="dialog-actions">
              <Button type="button" onClick={() => { setCustomRequestEditor(false); setCustomRequestId(''); }}>Cancel</Button>
              <Button type="button" onClick={(event) => { const form = event.currentTarget.form; if (form) void testCustomRequest(form); }} disabled={customRequestTestBusy}>{customRequestTestBusy ? 'Testing…' : 'Test request'}</Button>
              <Button variant="primary" type="submit">{customRequestId ? 'Save changes' : 'Save request'}</Button>
            </div>
          </form>
          )}
        </Dialog>
      )}

      {commandOpen && (
        <div className="palette-scrim" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setCommandOpen(false);
        }}>
          <section className="command-palette" role="dialog" aria-modal="true" aria-label="Command palette">
            <div className="command-input">
              <span aria-hidden="true">⌕</span>
              <input
                ref={commandRef}
                value={commandQuery}
                onChange={(event) => setCommandQuery(event.target.value)}
                placeholder="Search APIs, pages, environments…"
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown') {
                    event.preventDefault();
                    setActiveCommand((index) => Math.min(index + 1, Math.max(commandResults.length - 1, 0)));
                  } else if (event.key === 'ArrowUp') {
                    event.preventDefault();
                    setActiveCommand((index) => Math.max(index - 1, 0));
                  } else if (event.key === 'Enter') {
                    event.preventDefault();
                    commandResults[activeCommand]?.action();
                  }
                }}
              />
              <kbd>ESC</kbd>
            </div>
            <div className="command-results">
              {commandResults.map((item, index) => <button key={item.label} type="button" aria-selected={index === activeCommand} onMouseEnter={() => setActiveCommand(index)} onClick={item.action}>{item.label}<span>↵</span></button>)}
              {commandResults.length === 0 && <p>No matching commands</p>}
            </div>
            <footer><span>Navigate with ↑ ↓</span><span>Open with ↵</span></footer>
          </section>
        </div>
      )}

      {findOpen && (
        <div className="find-bar">
          <label htmlFor="find-input">Find in page</label>
          <input ref={findInputRef} id="find-input" autoFocus value={findQuery} onSelect={(event) => {
            findSelectionRef.current = {
              start: event.currentTarget.selectionStart ?? event.currentTarget.value.length,
              end: event.currentTarget.selectionEnd ?? event.currentTarget.value.length,
            };
          }} onChange={(event) => {
            const text = event.target.value;
            findSelectionRef.current = {
              start: event.target.selectionStart ?? text.length,
              end: event.target.selectionEnd ?? text.length,
            };
            setFindQuery(text);
            setFindMatch({ active: 0, total: 0 });
            if (findTimerRef.current !== null) window.clearTimeout(findTimerRef.current);
            findTimerRef.current = window.setTimeout(() => {
              void desktop.findInPage({ text }).then(() => {
                window.setTimeout(() => {
                  findInputRef.current?.focus({ preventScroll: true });
                  findInputRef.current?.setSelectionRange(
                    findSelectionRef.current.start,
                    findSelectionRef.current.end,
                  );
                }, 0);
              });
            }, 80);
          }} onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              void desktop.findInPage({ text: findQuery, findNext: true, forward: !event.shiftKey }).then(() => {
                window.setTimeout(() => findInputRef.current?.focus({ preventScroll: true }), 0);
              });
            }
            if (event.key === 'Escape') {
              setFindOpen(false);
              void desktop.stopFind();
            }
          }} />
          <span className="find-match" aria-live="polite">{findMatch.total ? `${findMatch.active} of ${findMatch.total}` : findQuery ? 'No matches' : 'Type to find'}</span>
          <Button onClick={() => { setFindOpen(false); void desktop.stopFind(); }}>Done</Button>
        </div>
      )}

      {closeRequest && (
        <Dialog title="Close Reqzen?" detail="Your workspace settings are saved. Access tokens stay in memory only for this app session." onClose={() => setCloseRequest(false)}>
          <div className="dialog-actions"><Button onClick={() => setCloseRequest(false)}>Keep open</Button><Button variant="primary" onClick={() => { void desktop.closeWindow(); }}>Close app</Button></div>
        </Dialog>
      )}

      {snapshotRemoveId && (
        <Dialog title="Remove this snapshot?" detail={`Only “${workspaceSnapshots.find((item) => item.id === snapshotRemoveId)?.name || 'this snapshot'}” and its APIs will be removed from the workspace. Other snapshots and your own environments will be kept.`} onClose={() => setSnapshotRemoveId(null)}>
          <div className="dialog-actions"><Button onClick={() => setSnapshotRemoveId(null)}>Cancel</Button><Button variant="danger" disabled={busy} onClick={() => { void removeSnapshot(snapshotRemoveId); }}>Remove snapshot</Button></div>
        </Dialog>
      )}
      {shortcutsOpen && (
        <Dialog title="Keyboard shortcuts" detail="Your configured shortcuts work throughout Reqzen." onClose={() => setShortcutsOpen(false)}>
          <div className="shortcut-list">
            <ShortcutRow label="Open command palette" keys={shortcut(platform, preferences.shortcuts.command)} />
            <ShortcutRow label="Open settings" keys={shortcut(platform, preferences.shortcuts.settings)} />
            <ShortcutRow label="Find in page" keys={shortcut(platform, preferences.shortcuts.find)} />
            <ShortcutRow label="Open snapshot" keys={shortcut(platform, preferences.shortcuts.snapshot)} />
            <ShortcutRow label="New request" keys={shortcut(platform, preferences.shortcuts.newRequest)} />
            <ShortcutRow label="Send current request" keys={shortcut(platform, preferences.shortcuts.send)} />
            <ShortcutRow label="Close the current panel" keys="Esc" />
            <ShortcutRow label="Go back" keys={platform === 'mac' ? '⌥ ←' : 'Alt + ←'} />
          </div>
          <div className="dialog-actions"><Button onClick={() => { setShortcutsOpen(false); openSettings('shortcuts'); }}>Customize</Button><Button variant="primary" onClick={() => setShortcutsOpen(false)}>Done</Button></div>
        </Dialog>
      )}

      {notice && (
        <div className={`toast toast-${notice.severity} ${noticeClosing ? 'toast-closing' : ''}`} role={notice.severity === 'error' ? 'alert' : 'status'} onMouseEnter={() => setNoticePaused(true)} onMouseLeave={() => setNoticePaused(false)} onFocus={() => setNoticePaused(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setNoticePaused(false); }}>
          <span className="toast-icon" aria-hidden="true">{notice.severity === 'success' ? '✓' : notice.severity === 'error' ? '!' : 'i'}</span>
          <span className="toast-message">{notice.message}</span>
          <button type="button" onClick={dismissNotice} aria-label="Dismiss notification">×</button>
        </div>
      )}
    </div>
  );
}

function NavButton({ active, icon, children, onClick }: { active: boolean; icon: string; children: ReactNode; onClick: () => void }) {
  return <button type="button" className={`nav-button ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined} onClick={onClick}><span aria-hidden="true">{icon}</span>{children}</button>;
}

function ShortcutRow({ label, keys }: { label: string; keys: string }) {
  return <div className="shortcut-row"><span>{label}</span><kbd>{keys}</kbd></div>;
}

function Field({ label, children, hint, required = false }: { label: string; children: ReactNode; hint?: string; required?: boolean }) {
  return <label className="field"><span>{label}{required && <span className="required-asterisk" aria-label="required"> *</span>}</span>{children}{hint && <small>{hint}</small>}</label>;
}

function Welcome({
  busy,
  onOpenSnapshot,
  onLocalScan,
  onGithubScan,
  onNewRequest,
  onSettings,
  onContinue,
  recentName,
  hasSnapshot,
}: {
  busy: boolean;
  onOpenSnapshot: () => void;
  onLocalScan: () => void;
  onGithubScan: () => void;
  onNewRequest: () => void;
  onSettings: () => void;
  onContinue: () => void;
  recentName: string;
  hasSnapshot: boolean;
}) {
  return (
    <div className="welcome-page">
      <div className="welcome-glow" aria-hidden="true" />
      <div className="welcome-inner">
        <div className="eyebrow"><span className="eyebrow-line" /> API DISCOVERY, WITHOUT THE SETUP</div>
        <h1>Point at code.<br /><span>Get a working API client.</span></h1>
        <p className="welcome-subtitle">Scan your project, explore its endpoints, and prepare requests in one calm, local-first workspace.</p>
        <div className="trust-row">
          <span><b>✓</b> Local-first</span><span><b>✓</b> No account</span><span><b>✓</b> Review before send</span>
        </div>
        {hasSnapshot && recentName && (
          <button className="recent-card" type="button" onClick={onContinue}>
            <span className="recent-icon">◫</span><span><strong>Continue where you left off</strong><small>{recentName}</small></span><b aria-hidden="true">→</b>
          </button>
        )}
        <div className="start-grid" aria-label="Choose a starting point">
          <button className="start-card start-primary" type="button" disabled={busy} onClick={onLocalScan}>
            <span className="start-icon">⌘</span><span className="start-label">01 · RECOMMENDED</span><strong>Scan a local project</strong><small>Find APIs from source code on this computer.</small><span className="card-arrow">→</span>
          </button>
          <button className="start-card" type="button" disabled={busy} onClick={onGithubScan}>
            <span className="start-icon start-icon-blue">↗</span><span className="start-label">02 · REPOSITORY</span><strong>Scan from GitHub</strong><small>Inspect a public or private repository.</small><span className="card-arrow">→</span>
          </button>
          <button className="start-card" type="button" disabled={busy} onClick={onOpenSnapshot}>
            <span className="start-icon start-icon-purple">▤</span><span className="start-label">03 · CATALOG</span><strong>Open a snapshot</strong><small>Continue with a saved Reqzen catalog.</small><span className="card-arrow">→</span>
          </button>
          <button className="start-card" type="button" disabled={busy} onClick={onNewRequest}>
            <span className="start-icon start-icon-green">＋</span><span className="start-label">04 · QUICK START</span><strong>New request</strong><small>Build a request without a catalog.</small><span className="card-arrow">→</span>
          </button>
        </div>
        <div className="welcome-bottom"><span>{hasSnapshot ? 'Need to adjust environments, tokens, or AI?' : 'Need to configure environments, tokens, or AI first?'}</span><button type="button" onClick={onSettings}>{hasSnapshot ? 'Manage workspace settings' : 'Configure workspace'} <span aria-hidden="true">→</span></button></div>
      </div>
    </div>
  );
}

function ProjectRow({ project }: { project: Project }) {
  return (
    <div className="project-row">
      <span className="project-icon">▱</span>
      <div><strong>{project.name}</strong><small>{project.manifest || project.frameworks?.join(' · ') || project.path}</small></div>
      <span className="project-count">{project.operations || 0} APIs</span>
    </div>
  );
}

function Catalog({
  operations,
  services,
  apiFields,
  onReorderFields,
  onConfigureFields,
  onExportSnapshot,
  selectedService,
  serviceName,
  onSelectService,
  onOpenOperation,
  onHideOperation,
  onNewRequest,
  snapshotName,
  aiIds,
  aiMessage,
  aiSearching,
  search,
  onSearch,
  onAiSearch,
  columnWidths,
  onColumnWidths,
}: {
  operations: Operation[];
  services: Service[];
  apiFields: ApiFieldDefinition[];
  onReorderFields: (fields: ApiFieldDefinition[]) => Promise<boolean>;
  onConfigureFields: () => void;
  onExportSnapshot: () => void;
  selectedService: string;
  serviceName: string;
  onSelectService: (serviceId: string) => void;
  onOpenOperation: (operation: Operation) => void;
  onHideOperation: (operation: Operation) => void;
  onNewRequest: () => void;
  snapshotName: string;
  aiIds: string[];
  aiMessage: string;
  aiSearching: boolean;
  search: string;
  onSearch: (value: string) => void;
  onAiSearch: () => void;
  columnWidths: number[] | null;
  onColumnWidths: (widths: number[]) => void;
}) {
  const [servicesCollapsed, setServicesCollapsed] = useState(false);
  const [servicesSide, setServicesSide] = useState<'left' | 'right'>('left');
  const [serviceWidth, setServiceWidth] = useState(220);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [draggedColumn, setDraggedColumn] = useState('');
  const catalogActionsRef = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismiss = (event: MouseEvent) => {
      if (catalogActionsRef.current && !catalogActionsRef.current.contains(event.target as Node)) catalogActionsRef.current.open = false;
    };
    document.addEventListener('mousedown', dismiss);
    return () => document.removeEventListener('mousedown', dismiss);
  }, []);
  const aiSet = useMemo(() => new Set(aiIds), [aiIds]);
  const visibleFields = apiFields.filter((field) => field.visible);
  const requestBuilderQuery = search.trim().split(/\s+/).length >= 3
    && /\b(create|add|update|edit|delete|remove|get|fetch|find|retrieve|list|show|send|upload|download)\b/i.test(search);
  const pageCount = Math.max(1, Math.ceil(operations.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const pageOperations = operations.slice((currentPage - 1) * pageSize, currentPage * pageSize);
  const pageStart = operations.length ? (currentPage - 1) * pageSize + 1 : 0;
  const pageEnd = Math.min(currentPage * pageSize, operations.length);
  const columnCount = visibleFields.length;
  const defaultColumnWidth = (field: ApiFieldDefinition) => {
    if (field.key === 'httpMethod') return 62;
    if (field.key === 'pathTemplate') return 260;
    if (field.key === 'summary' || field.key === 'description') return 320;
    if (field.key === 'contractVersion') return 80;
    return 140;
  };
  const [catalogColumnWidths, setCatalogColumnWidths] = useState<number[]>(() => [
    ...visibleFields.map((field, index) => columnWidths?.[index] ?? defaultColumnWidth(field)),
  ]);
  useEffect(() => setPage(1), [search, selectedService]);
  useEffect(() => {
    if (page > pageCount) setPage(pageCount);
  }, [page, pageCount]);
  useEffect(() => {
    setCatalogColumnWidths((current) => Array.from({ length: columnCount }, (_, index) =>
      current[index] ?? defaultColumnWidth(visibleFields[index])));
  }, [columnCount, apiFields]);
  const visiblePageNumbers = Array.from({ length: pageCount }, (_, index) => index + 1)
    .filter((number) => number === 1 || number === pageCount || Math.abs(number - currentPage) <= 1);
  const columnsStyle: CSSProperties = {
    gridTemplateColumns: catalogColumnWidths.map((width) => `${width}px`).join(' '),
    minWidth: `${catalogColumnWidths.reduce((total, width) => total + width, 0) + (catalogColumnWidths.length - 1) * 12}px`,
  };
  const resizeColumn = (index: number, event: ReactPointerEvent<HTMLSpanElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = catalogColumnWidths[index];
    const move = (moveEvent: PointerEvent) => {
      setCatalogColumnWidths((current) => current.map((width, currentIndex) =>
        currentIndex === index ? Math.max(60, Math.min(1200, startWidth + moveEvent.clientX - startX)) : width));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      setCatalogColumnWidths((current) => {
        onColumnWidths(current);
        return current;
      });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };
  const resizeColumnWithKeyboard = (index: number, direction: number) => {
    const next = catalogColumnWidths.map((width, currentIndex) =>
      currentIndex === index ? Math.max(60, Math.min(1200, width + direction * 10)) : width);
    setCatalogColumnWidths(next);
    onColumnWidths(next);
  };
  const startServiceResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = serviceWidth;
    const direction = servicesSide === 'left' ? 1 : -1;
    const move = (moveEvent: PointerEvent) => {
      setServiceWidth(Math.max(180, Math.min(420, startWidth + (moveEvent.clientX - startX) * direction)));
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  };
  return (
    <div className="catalog-page">
      <div className="page-heading">
        <div><p className="breadcrumb">WORKSPACE <span>/</span> CATALOG</p><h1>API catalog</h1><p className="page-description">Browse and prepare requests across your services.</p></div>
      </div>
      {aiMessage && <div className="ai-search-message" role="status">{aiMessage}</div>}
      <div className={`catalog-layout services-${servicesSide} ${servicesCollapsed ? 'services-collapsed' : ''}`} style={{ '--service-width': `${serviceWidth}px` } as CSSProperties}>
        <aside className="service-list" aria-label="Services">
          <p className="section-overline"><span>SERVICES · {services.length}</span><span className="service-controls"><button type="button" aria-label={`Move services to ${servicesSide === 'left' ? 'right' : 'left'}`} onClick={() => setServicesSide((side) => side === 'left' ? 'right' : 'left')}>⇄</button><button type="button" aria-label="Collapse services" onClick={() => setServicesCollapsed(true)}>‹</button></span></p>
          <button className={`service-row ${selectedService === '' ? 'selected' : ''}`} onClick={() => onSelectService('')} type="button"><span className="service-bullet">◈</span>All services <span className="service-count">{operations.length}</span></button>
          {services.map((service) => (
            <button key={service.serviceId} className={`service-row ${selectedService === service.serviceId ? 'selected' : ''}`} onClick={() => onSelectService(service.serviceId)} type="button">
              <span className="service-bullet">◈</span><span className="service-name">{service.name}</span>
            </button>
          ))}
          <div className="service-list-bottom"><span className="status-dot" />Snapshot ready</div>
        </aside>
        {!servicesCollapsed && <div className="panel-resizer services-resizer" role="separator" aria-label="Resize services" aria-orientation="vertical" onPointerDown={startServiceResize} />}
        {servicesCollapsed && <button className="services-expand" type="button" aria-label="Expand services" onClick={() => setServicesCollapsed(false)}>›</button>}
        <section className="operation-list" aria-label="API operations">
          <div className="operation-list-head">
            <div><h2>{serviceName}</h2><p>{operations.length} operations{snapshotName ? ` · ${snapshotName}` : ''}</p></div>
            <div className="operation-list-tools">
              <details ref={catalogActionsRef} className="catalog-actions" onKeyDown={(event) => { if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); } }}>
                <summary aria-label="Catalog actions" title="Catalog actions"><span aria-hidden="true">•••</span></summary>
                <div className="catalog-actions-menu" role="menu">
                  <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onNewRequest(); }}>New request</button>
                  <div className="overflow-divider" />
                  <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onConfigureFields(); }}>Configure fields</button>
                  <button type="button" role="menuitem" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onExportSnapshot(); }}>Export snapshot</button>
                </div>
              </details>
            </div>
          </div>
          <div className="catalog-command-area">
            <div className="catalog-command" role="search">
              <span className="catalog-command-icon" aria-hidden="true">⌕</span>
              <AutoGrowTextarea
                rows={1}
                aria-label="Search APIs or describe the request to build"
                aria-describedby="catalog-command-hint"
                value={search}
                onChange={(event) => onSearch(event.target.value)}
                placeholder="Search APIs or describe a request…"
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey) {
                    event.preventDefault();
                    onAiSearch();
                  } else if (event.key === 'Escape' && search) {
                    event.preventDefault();
                    onSearch('');
                  }
                }}
              />
              {search && <button type="button" className="search-clear" aria-label="Clear search" onClick={() => onSearch('')}>×</button>}
              <button type="button" className="catalog-command-action" onClick={onAiSearch} disabled={aiSearching || !search.trim()} aria-busy={aiSearching}>
                {aiSearching ? 'Finding…' : requestBuilderQuery ? 'Build request' : 'Open best match'}
                {!aiSearching && <span aria-hidden="true">↵</span>}
              </button>
            </div>
            <div className="catalog-command-hint" id="catalog-command-hint">
              <span>Filter by path, method, or service — or describe what you want to do.</span>
              <span><kbd>Enter</kbd> to open <span aria-hidden="true">·</span> <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line</span>
            </div>
          </div>
          {operations.length ? (
            <div className="operation-table custom-columns">
              <div className="operation-table-head" style={columnsStyle}>
                {visibleFields.map((field, index) => (
                  <span
                    className={`catalog-column-heading ${draggedColumn === fieldId(field) ? 'dragging' : ''}`}
                    key={fieldId(field)}
                    draggable
                    title={`Drag ${field.label} left or right to reorder`}
                    onDragStart={(event) => {
                      event.dataTransfer.effectAllowed = 'move';
                      event.dataTransfer.setData('text/plain', fieldId(field));
                      setDraggedColumn(fieldId(field));
                    }}
                    onDragEnd={() => setDraggedColumn('')}
                    onDragOver={(event) => {
                      event.preventDefault();
                      event.dataTransfer.dropEffect = 'move';
                    }}
                    onDrop={(event) => {
                      event.preventDefault();
                      const sourceId = event.dataTransfer.getData('text/plain') || draggedColumn;
                      const targetId = fieldId(field);
                      if (sourceId === targetId) return;
                      const sourceVisibleIndex = visibleFields.findIndex((entry) => fieldId(entry) === sourceId);
                      const targetVisibleIndex = visibleFields.findIndex((entry) => fieldId(entry) === targetId);
                      void onReorderFields(moveApiField(apiFields, sourceId, targetId)).then((ok) => {
                        if (!ok) return;
                        setCatalogColumnWidths((current) => {
                          const next = [...current];
                          if (sourceVisibleIndex >= 0 && targetVisibleIndex >= 0) {
                            const [width] = next.splice(sourceVisibleIndex, 1);
                            next.splice(targetVisibleIndex, 0, width);
                          }
                          onColumnWidths(next);
                          return next;
                        });
                      });
                      setDraggedColumn('');
                    }}
                  >
                    <span>{field.label}</span>
                    <span
                      className="column-resizer"
                      role="separator"
                      aria-label={`Resize ${field.label} column`}
                      aria-orientation="vertical"
                      tabIndex={0}
                      onPointerDown={(event) => resizeColumn(index, event)}
                      onKeyDown={(event) => {
                        if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
                          event.preventDefault();
                          resizeColumnWithKeyboard(index, event.key === 'ArrowRight' ? 1 : -1);
                        }
                      }}
                    />
                  </span>
                ))}
              </div>
              <div className="operation-rows">
              {pageOperations.map((operation) => (
                <div className="operation-row-wrap" key={operation.operationId}>
                <button className={`operation-row ${aiSet.has(operation.operationId) ? 'ai-suggested' : ''}`} type="button" style={columnsStyle} onClick={() => onOpenOperation(operation)}>
                  {visibleFields.map((field) => {
                    const value = apiFieldValue(operation, field);
                    if (field.kind === 'operation' && field.key === 'httpMethod') return <MethodBadge key={`${field.kind}:${field.key}`} method={operation.httpMethod} />;
                    if (field.kind === 'operation' && field.key === 'pathTemplate') return (
                      <span className="operation-path" key={`${field.kind}:${field.key}`}>
                        <code>{value}</code>
                        <span className="operation-path-badges">
                          <OperationStatusBadges operation={operation} />
                          {aiSet.has(operation.operationId) && <span className="ai-badge">AI suggested</span>}
                        </span>
                      </span>
                    );
                    if (field.kind === 'operation' && field.key === 'summary') return (
                      <span className="operation-summary" key={`${field.kind}:${field.key}`}>
                        <strong>{value}</strong>
                        <small>{operation.description || 'No API description available.'}</small>
                        {operation.documentationSource && <em>{operation.documentationSource === 'spec' ? 'Source documentation' : operation.documentationSource === 'template' ? 'Factual fallback' : 'AI-generated'}</em>}
                      </span>
                    );
                    return (
                      <span className={`operation-custom-field operation-field-${field.key}`} key={`${field.kind}:${field.key}`} title={`${field.label}: ${value}`}>
                        {value}
                      </span>
                    );
                  })}
                </button>
                <button
                  className="operation-hide-action"
                  type="button"
                  aria-label={`Hide ${operation.httpMethod} ${operation.pathTemplate} from catalog`}
                  title="Hide from catalog"
                  onClick={() => onHideOperation(operation)}
                >Hide</button>
                </div>
              ))}
              </div>
              <nav className="catalog-pagination" aria-label="Catalog pages">
                <span className="pagination-summary">{pageStart}–{pageEnd} of {operations.length}</span>
                <label className="pagination-size">Rows
                  <select value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}>
                    <option value={10}>10</option>
                    <option value={25}>25</option>
                    <option value={50}>50</option>
                    <option value={100}>100</option>
                  </select>
                </label>
                <div className="pagination-controls">
                  <button type="button" aria-label="Previous page" disabled={currentPage === 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>‹</button>
                  {visiblePageNumbers.map((number, index) => (
                    <span className="pagination-page-wrap" key={number}>
                      {index > 0 && number - visiblePageNumbers[index - 1] > 1 && <span className="pagination-gap" aria-hidden="true">…</span>}
                      <button type="button" className={number === currentPage ? 'active' : ''} aria-label={`Page ${number}`} aria-current={number === currentPage ? 'page' : undefined} onClick={() => setPage(number)}>{number}</button>
                    </span>
                  ))}
                  <button type="button" aria-label="Next page" disabled={currentPage === pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>›</button>
                </div>
              </nav>
            </div>
          ) : (
            <div className="empty-list"><span className="empty-icon">⌕</span><h3>No matching APIs</h3><p>Try a different search or select another service.</p></div>
          )}
        </section>
      </div>
    </div>
  );
}

function RequestBodyEditor({
  method,
  operation,
  body,
  onChange,
  headers = '',
  onError,
  compact = false,
}: {
  method: string;
  operation?: Operation;
  body: RequestBodyDefinition;
  onChange: (body: RequestBodyDefinition) => void;
  headers?: string;
  onError?: (message: string) => void;
  compact?: boolean;
}) {
  const contract = bodyMediaTypesForOperation(operation);
  const explicitMediaType = customRequestContentType(parseCustomRequestHeaders(headers));
  const bodyMediaType = effectiveBodyMediaType(body);
  const effectiveMediaType = explicitMediaType || bodyMediaType;
  const jsonProblem = body.mode === 'raw' && body.format === 'json' && body.value.trim()
    ? (() => { try { JSON.parse(body.value); return ''; } catch (error) { return errorMessage(error); } })()
    : '';
  const xmlProblem = body.mode === 'raw' && body.format === 'xml' && body.value.trim()
    && new DOMParser().parseFromString(body.value, 'application/xml').querySelector('parsererror')
    ? 'Enter valid XML.' : '';
  const requiredProblem = contract.required && body.mode === 'none'
    ? 'This operation declares a required request body.'
    : '';
  const unsupportedWarning = effectiveMediaType && contract.mediaTypes.length
    && !contract.mediaTypes.includes(effectiveMediaType) && !(effectiveMediaType === 'multipart/form-data'
      && contract.mediaTypes.some((type) => type.startsWith('multipart/')))
    ? `The contract does not list ${effectiveMediaType}.`
    : '';
  const mismatchWarning = explicitMediaType && bodyMediaType && mediaTypeBase(explicitMediaType) !== mediaTypeBase(bodyMediaType)
    ? `The explicit header is ${explicitMediaType}, while this body serializes as ${bodyMediaType}.`
    : '';
  const setMode = (mode: RequestBodyMode) => {
    if (mode === body.mode) return;
    const preferred = contract.recommendedMediaType;
    if (mode === 'none') onChange(emptyRequestBody());
    else if (mode === 'raw') {
      const rawMediaType = preferred
        && !preferred.includes('form-data')
        && preferred !== 'application/x-www-form-urlencoded'
        && preferred !== 'application/octet-stream'
        ? preferred : mediaTypeForFormat(body.format, body.mediaType) || 'application/json';
      onChange({
        ...body,
        mode,
        format: formatForMediaType(rawMediaType),
        mediaType: rawMediaType,
        file: null,
      });
    }
    else if (mode === 'form-urlencoded') onChange({ ...body, mode, mediaType: 'application/x-www-form-urlencoded', fields: body.fields.length ? body.fields : [{ key: '', value: '', enabled: true }] });
    else if (mode === 'multipart') onChange({
      ...body,
      mode,
      mediaType: preferred?.startsWith('multipart/') ? preferred : 'multipart/form-data',
      multipartFields: body.multipartFields.length ? body.multipartFields : [{ kind: 'text', key: '', value: '', enabled: true }],
    });
    else if (mode === 'binary') onChange({ ...body, mode, mediaType: body.mediaType === 'application/octet-stream' ? body.mediaType : 'application/octet-stream', file: null });
    else onChange({ ...body, mode, mediaType: 'application/json', query: body.query, variables: body.variables || '{}' });
  };
  const chooseFile = async (index: number | null) => {
    const result = record(await window.desktop.pickRequestFile());
    if (result.ok !== true) {
      if (result.cancelled !== true) throw new Error(arrayOf<string>(result.problems)[0] || 'The file could not be selected.');
      return;
    }
    const file = {
      id: String(result.id || ''),
      name: String(result.name || ''),
      size: Number(result.size || 0),
      contentType: String(result.contentType || 'application/octet-stream'),
    };
    if (index === null) onChange({ ...body, file, mediaType: file.contentType });
    else onChange({
      ...body,
      multipartFields: body.multipartFields.map((field, fieldIndex) =>
        fieldIndex === index ? { ...field, kind: 'file', file, value: '' } : field),
    });
  };
  return (
    <section className={`request-body-editor${compact ? ' compact' : ''}`} aria-label="Request body">
      <div className="request-body-editor-head">
        <div><strong>Request body</strong><small>{contract.required ? 'Required by this operation.' : ['POST', 'PUT', 'PATCH'].includes(method) ? 'Choose how this request is serialized.' : method === 'DELETE' ? 'No body is sent unless you add one.' : 'This method normally has no body.'}</small></div>
        <span className={`body-contract-status${requiredProblem || jsonProblem || xmlProblem ? ' invalid' : ''}`}>{effectiveMediaType || 'No body'}</span>
      </div>
      <div className="request-body-mode-grid">
        <Field label="Body type">
          <select value={body.mode} onChange={(event) => setMode(event.target.value as RequestBodyMode)}>
            <option value="none">None</option>
            <option value="raw">Raw</option>
            <option value="form-urlencoded">Form fields</option>
            <option value="multipart">Multipart</option>
            <option value="binary">Binary file</option>
            <option value="graphql">GraphQL</option>
          </select>
        </Field>
        {body.mode === 'raw' && (
          <Field label="Format">
            <select value={body.format} onChange={(event) => {
              const format = event.target.value as RequestBodyFormat;
              onChange({ ...body, format, mediaType: mediaTypeForFormat(format, body.mediaType) });
            }}>
              <option value="json">JSON</option>
              <option value="xml">XML</option>
              <option value="text">Text</option>
              <option value="javascript">JavaScript</option>
              <option value="html">HTML</option>
              <option value="custom">Custom</option>
            </select>
          </Field>
        )}
        {body.mode !== 'none' && body.mode !== 'form-urlencoded' && body.mode !== 'graphql' && (
          <Field label="Content-Type" hint={contract.mediaTypes.length ? `Declared: ${contract.mediaTypes.join(', ')}` : undefined}>
            {contract.mediaTypes.length > 1 ? (
              <select value={body.mediaType} onChange={(event) => onChange({ ...body, mediaType: event.target.value, format: formatForMediaType(event.target.value) })}>
                {contract.mediaTypes.map((mediaType) => <option key={mediaType} value={mediaType}>{mediaType}</option>)}
                {!contract.mediaTypes.includes(body.mediaType) && body.mediaType && <option value={body.mediaType}>{body.mediaType} (custom)</option>}
              </select>
            ) : <input value={body.mediaType} onChange={(event) => onChange({ ...body, mediaType: event.target.value })} placeholder="application/json" />}
          </Field>
        )}
      </div>
      {requiredProblem && <p className="field-error">{requiredProblem}</p>}
      {unsupportedWarning && <p className="body-warning">{unsupportedWarning}</p>}
      {mismatchWarning && <p className="body-warning">{mismatchWarning}</p>}
      {body.mode === 'raw' && (
        <>
          <div className="body-editor-toolbar">
            {body.format === 'json' && <Button type="button" disabled={!body.value.trim() || !!jsonProblem} onClick={() => onChange({ ...body, value: JSON.stringify(JSON.parse(body.value), null, 2) })}>Format JSON</Button>}
            {body.format === 'xml' && <Button type="button" disabled={!body.value.trim() || !!xmlProblem} onClick={() => onChange({ ...body, value: prettyXml(body.value) || body.value })}>Format XML</Button>}
            {contract.schema !== undefined && <Button type="button" onClick={() => onChange({ ...body, value: JSON.stringify(schemaExample(contract.schema), null, 2) })}>Generate example</Button>}
          </div>
          <textarea className="code-editor request-body-textarea" rows={8} spellCheck={false} value={body.value} onChange={(event) => onChange({ ...body, value: event.target.value })} placeholder={body.format === 'json' ? '{\n  \"example\": true\n}' : 'Enter the request body'} />
          {jsonProblem && <p className="field-error">{jsonProblem}</p>}
          {xmlProblem && <p className="field-error">{xmlProblem}</p>}
        </>
      )}
      {body.mode === 'form-urlencoded' && (
        <div className="body-fields-editor">
          {body.fields.map((field, index) => <div className="body-field-row" key={`form-${index}`}>
            <input type="checkbox" aria-label={`Enable ${field.key || `field ${index + 1}`}`} checked={field.enabled} onChange={(event) => onChange({ ...body, fields: body.fields.map((item, itemIndex) => itemIndex === index ? { ...item, enabled: event.target.checked } : item) })} />
            <input aria-label="Field name" value={field.key} onChange={(event) => onChange({ ...body, fields: body.fields.map((item, itemIndex) => itemIndex === index ? { ...item, key: event.target.value } : item) })} placeholder="Field name" />
            <input aria-label="Field value" value={field.value} onChange={(event) => onChange({ ...body, fields: body.fields.map((item, itemIndex) => itemIndex === index ? { ...item, value: event.target.value } : item) })} placeholder="Value" />
            <button type="button" className="icon-button" aria-label="Remove field" onClick={() => onChange({ ...body, fields: body.fields.filter((_, itemIndex) => itemIndex !== index) })}>×</button>
          </div>)}
          <Button type="button" onClick={() => onChange({ ...body, fields: [...body.fields, { key: '', value: '', enabled: true }] })}>Add field</Button>
        </div>
      )}
      {body.mode === 'multipart' && (
        <div className="body-fields-editor">
          {body.multipartFields.map((field, index) => <div className="body-field-row multipart-field-row" key={`multipart-${index}`}>
            <input type="checkbox" aria-label={`Enable ${field.key || `part ${index + 1}`}`} checked={field.enabled} onChange={(event) => onChange({ ...body, multipartFields: body.multipartFields.map((item, itemIndex) => itemIndex === index ? { ...item, enabled: event.target.checked } : item) })} />
            <select aria-label="Part type" value={field.kind} onChange={(event) => onChange({ ...body, multipartFields: body.multipartFields.map((item, itemIndex) => itemIndex === index ? { ...item, kind: event.target.value as 'text' | 'file' } : item) })}><option value="text">Text</option><option value="file">File</option></select>
            <input aria-label="Part name" value={field.key} onChange={(event) => onChange({ ...body, multipartFields: body.multipartFields.map((item, itemIndex) => itemIndex === index ? { ...item, key: event.target.value } : item) })} placeholder="Part name" />
            {field.kind === 'text'
              ? <input aria-label="Part value" value={field.value} onChange={(event) => onChange({ ...body, multipartFields: body.multipartFields.map((item, itemIndex) => itemIndex === index ? { ...item, value: event.target.value } : item) })} placeholder="Value" />
              : <Button type="button" onClick={() => { void chooseFile(index).catch((error) => onError?.(errorMessage(error))); }}>{field.file?.name || 'Choose file'}</Button>}
            <button type="button" className="icon-button" aria-label="Remove part" onClick={() => onChange({ ...body, multipartFields: body.multipartFields.filter((_, itemIndex) => itemIndex !== index) })}>×</button>
          </div>)}
          <Button type="button" onClick={() => onChange({ ...body, multipartFields: [...body.multipartFields, { kind: 'text', key: '', value: '', enabled: true }] })}>Add part</Button>
        </div>
      )}
      {body.mode === 'binary' && (
        <div className="binary-body-picker">
          <Button type="button" onClick={() => { void chooseFile(null).catch((error) => onError?.(errorMessage(error))); }}>{body.file?.name || 'Choose file'}</Button>
          <span>{body.file ? `${body.file.name} · ${Math.round(body.file.size / 1024)} KB` : 'The selected file is read by the desktop app only when the request is sent.'}</span>
        </div>
      )}
      {body.mode === 'graphql' && (
        <div className="graphql-body-editor">
          <Field label="Query"><textarea className="code-editor" rows={7} value={body.query} onChange={(event) => onChange({ ...body, query: event.target.value })} placeholder={'query Example($id: ID!) {\\n  item(id: $id) { id name }\\n}'} /></Field>
          <Field label="Variables"><textarea className="code-editor" rows={4} value={body.variables} onChange={(event) => onChange({ ...body, variables: event.target.value })} placeholder={'{"id":"example"}'} /></Field>
        </div>
      )}
    </section>
  );
}

function RequestDialog({
  operation,
  workspaceId,
  tokenTypes,
  environments,
  activeEnvironmentId,
  onEnvironment,
  token,
  onToken,
  useAccessToken,
  onUseAccessToken,
  values,
  onValues,
  requestDocument,
  onRequestDocument,
  onApplyRequestDocument,
  requestPlanningBusy,
  headers,
  onHeaders,
  body,
  onBody,
  showHeaderParameters,
  response,
  onVariablesSaved,
  onNotify,
  busy,
  isFavourite,
  collections,
  onFavourite,
  onHide,
  onAddToCollection,
  onSend,
  documentationBusy,
  onDocument,
  customFields,
  onSaveCustomFields,
  onClose,
  sendShortcut,
}: {
  operation: Operation;
  workspaceId: string;
  tokenTypes: TokenType[];
  environments: Environment[];
  activeEnvironmentId: string;
  onEnvironment: (id: string) => void;
  token: string;
  onToken: (token: string) => void;
  useAccessToken: boolean;
  onUseAccessToken: (use: boolean) => void;
  values: Record<string, string>;
  onValues: (values: Record<string, string>) => void;
  requestDocument: string;
  onRequestDocument: (document: string) => void;
  onApplyRequestDocument: () => void;
  requestPlanningBusy: boolean;
  headers: string;
  onHeaders: (headers: string) => void;
  body: RequestBodyDefinition;
  onBody: (body: RequestBodyDefinition) => void;
  showHeaderParameters: boolean;
  response: Record<string, unknown> | null;
  onVariablesSaved: (variables: Variable[]) => void;
  onNotify: (message: string, severity?: Severity) => void;
  busy: boolean;
  isFavourite: boolean;
  collections: Library['collections'];
  onFavourite: () => void;
  onHide: () => void;
  onAddToCollection: (collectionId: string) => void;
  onSend: () => void;
  documentationBusy: boolean;
  onDocument: () => void;
  customFields: CustomFieldDefinition[];
  onSaveCustomFields: (values: Record<string, string>) => Promise<boolean>;
  onClose: () => void;
  sendShortcut: string;
}) {
  const environment = environments.find((item) => (item.id || item.environmentId) === activeEnvironmentId);
  const [selectedTokenTypeId, setSelectedTokenTypeId] = useState('');
  const [generatingToken, setGeneratingToken] = useState(false);
  const [tokenStatus, setTokenStatus] = useState('');
  const [responseView, setResponseView] = useState<'raw' | 'json' | 'xml'>('raw');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyScope, setHistoryScope] = useState<'request' | 'workspace' | 'pinned' | 'all'>('request');
  const [historyEntries, setHistoryEntries] = useState<RequestHistoryEntry[]>([]);
  const [historyQuery, setHistoryQuery] = useState('');
  const [historyPage, setHistoryPage] = useState(0);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [selectedHistory, setSelectedHistory] = useState<RequestHistoryEntry | null>(null);
  const [historyBusy, setHistoryBusy] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [propertyStatus, setPropertyStatus] = useState('');
  const [exportConfirm, setExportConfirm] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [historyClearTarget, setHistoryClearTarget] = useState<'request' | 'workspace' | null>(null);
  const [compareHistory, setCompareHistory] = useState(false);
  const historyRequestSequence = useRef(0);
  const historyButtonRef = useRef<HTMLButtonElement>(null);
  const [valueToUse, setValueToUse] = useState<{ path: string; value: unknown; segments?: string[] } | null>(null);
  const closeValueDialog = useCallback(() => setValueToUse(null), []);
  const parameters = requestBuilderParameters(operation, showHeaderParameters);
  const bodyMethod = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(operation.httpMethod);
  const requestUrl = routeUrl(operation, environment, Object.fromEntries(parameters.filter((parameter) =>
    parameter.in === 'path').map((parameter) => [parameter.name, values[parameter.name] || `{${parameter.name}}`])));
  const displayedResult = selectedHistory?.response || response;
  const resultProblems = arrayOf<string>(displayedResult?.problems);
  const rawResponse = displayedResult
    ? typeof displayedResult.body === 'string' ? displayedResult.body : JSON.stringify(displayedResult.body ?? displayedResult, null, 2)
    : '';
  const formattedJson = useMemo(() => {
    if (!displayedResult) return null;
    try {
      return JSON.stringify(typeof displayedResult.body === 'string'
        ? JSON.parse(displayedResult.body)
        : displayedResult.body ?? displayedResult, null, 2);
    } catch {
      return null;
    }
  }, [displayedResult]);
  const responseProperties = useMemo(() => {
    if (formattedJson === null) {
      const items = rawResponse.trim().startsWith('<') ? xmlProperties(rawResponse) : [];
      return { items, limited: items.length >= 500 };
    }
    try {
      return jsonProperties(JSON.parse(formattedJson));
    } catch {
      return { items: [], limited: false };
    }
  }, [formattedJson, rawResponse]);
  const formattedXml = useMemo(() => rawResponse.trim().startsWith('<') ? prettyXml(rawResponse) : null, [rawResponse]);
  useEffect(() => {
    setResponseView(formattedJson !== null ? 'json' : formattedXml !== null ? 'xml' : 'raw');
  }, [formattedJson, formattedXml]);
  const displayedResponse = responseView === 'json' ? formattedJson || rawResponse
    : responseView === 'xml' ? formattedXml || rawResponse
      : rawResponse;
  const refreshHistory = useCallback(async () => {
    const sequence = ++historyRequestSequence.current;
    setHistoryBusy(true);
    setHistoryError('');
    try {
      const result = record(await window.desktop.listRequestHistory({
        ...(historyScope === 'all' ? {} : { workspaceId }),
        operationId: historyScope === 'request' ? operation.operationId : '',
        pinned: historyScope === 'pinned',
        query: historyQuery,
        limit: 25,
        offset: historyPage * 25,
      }));
      if (sequence !== historyRequestSequence.current) return;
      setHistoryEntries(arrayOf<RequestHistoryEntry>(result.entries));
      setHistoryTotal(typeof result.total === 'number' ? result.total : 0);
    } catch (error) {
      if (sequence === historyRequestSequence.current) setHistoryError(errorMessage(error));
    } finally {
      if (sequence === historyRequestSequence.current) setHistoryBusy(false);
    }
  }, [historyPage, historyQuery, historyScope, operation.operationId, workspaceId]);
  useEffect(() => {
    void refreshHistory();
  }, [refreshHistory, response?.historyId]);
  useEffect(() => {
    if (response?.historyId) setSelectedHistory(null);
  }, [response?.historyId]);
  useEffect(() => {
    if (!historyOpen) setSelectedHistory(null);
  }, [historyOpen]);
  useEffect(() => {
    if (!historyOpen || valueToUse) return;
    const closeHistory = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setHistoryOpen(false);
      historyButtonRef.current?.focus();
    };
    window.addEventListener('keydown', closeHistory, true);
    return () => window.removeEventListener('keydown', closeHistory, true);
  }, [historyOpen, valueToUse]);
  const selectHistory = async (id: string) => {
    setHistoryError('');
    setExportConfirm(false);
    setDeleteConfirm(false);
    setCompareHistory(false);
    try {
      const result = record(await window.desktop.getRequestHistory(id));
      const entry = record(result.entry);
      setSelectedHistory(Object.keys(entry).length > 0 ? entry as unknown as RequestHistoryEntry : null);
    } catch (error) {
      setSelectedHistory(null);
      setHistoryError(errorMessage(error));
    }
  };
  const pinHistory = async () => {
    if (!selectedHistory) return;
    try {
      const result = record(await window.desktop.pinRequestHistory({ id: selectedHistory.id, pinned: !selectedHistory.pinned }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      await refreshHistory();
      await selectHistory(selectedHistory.id);
    } catch (error) {
      setHistoryError(errorMessage(error));
    }
  };
  const deleteHistory = async () => {
    if (!selectedHistory) return;
    try {
      const result = record(await window.desktop.deleteRequestHistory(selectedHistory.id));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setSelectedHistory(null);
      await refreshHistory();
    } catch (error) {
      setHistoryError(errorMessage(error));
    }
  };
  const curlCommand = useMemo(() => {
    const query = new URLSearchParams();
    for (const parameter of parameters.filter((item) => item.in === 'query' && values[item.name])) {
      query.set(parameter.name, values[parameter.name]);
    }
    const urlWithQuery = `${requestUrl}${query.size > 0 ? `${requestUrl.includes('?') ? '&' : '?'}${query.toString()}` : ''}`;
    const lines = [`curl -X ${operation.httpMethod} ${shellQuote(urlWithQuery)}`];
    if (useAccessToken) lines.push(`  -H 'Authorization: Bearer <TOKEN>'`);
    for (const [name, value] of Object.entries(Object.fromEntries(headers.split(/\r?\n/).map((line) => {
      const separator = line.indexOf(':');
      return separator > 0 ? [line.slice(0, separator).trim(), line.slice(separator + 1).trim()] as const : null;
    }).filter((entry): entry is readonly [string, string] => entry !== null)))) {
      if (body.mode === 'multipart' && name.toLowerCase() === 'content-type') continue;
      lines.push(`  -H ${shellQuote(`${name}: ${value}`)}`);
    }
    for (const parameter of parameters.filter((item) => item.in === 'header' && values[item.name])) {
      lines.push(`  -H ${shellQuote(`${parameter.name}: ${values[parameter.name]}`)}`);
    }
    const curlContentType = effectiveBodyMediaType(body);
    if (curlContentType && body.mode !== 'multipart' && !Object.keys(Object.fromEntries(headers.split(/\r?\n/).flatMap((line) => {
      const separator = line.indexOf(':');
      return separator > 0 ? [[line.slice(0, separator).trim().toLowerCase(), '']] : [];
    }))).includes('content-type')) {
      lines.push(`  -H ${shellQuote(`Content-Type: ${curlContentType}`)}`);
    }
    if (body.mode === 'raw' && body.value) lines.push(`  --data-raw ${shellQuote(body.value)}`);
    if (body.mode === 'form-urlencoded') {
      for (const field of body.fields.filter((field) => field.enabled && field.key)) {
        lines.push(`  --data-urlencode ${shellQuote(`${field.key}=${field.value}`)}`);
      }
    }
    if (body.mode === 'graphql') lines.push(`  --data-raw ${shellQuote(graphqlBodyValue(body))}`);
    if (body.mode === 'multipart') {
      for (const field of body.multipartFields.filter((field) => field.enabled && field.key)) {
        lines.push(`  --form ${shellQuote(field.kind === 'file' ? `${field.key}=@${field.file?.name || '<choose-file>'}` : `${field.key}=${field.value}`)}`);
      }
    }
    if (body.mode === 'binary') lines.push(`  --data-binary ${shellQuote(`@${body.file?.name || '<choose-file>'}`)}`);
    return lines.join(' \\\n');
  }, [body, headers, operation.httpMethod, parameters, requestUrl, useAccessToken, values]);
  const [copyState, setCopyState] = useState<'idle' | 'response' | 'curl'>('idle');
  const [authOpen, setAuthOpen] = useState(true);
  const [requestSplit, setRequestSplit] = useState(52);
  const [requestWidth, setRequestWidth] = useState<number | null>(null);
  const [requestRight, setRequestRight] = useState(0);
  const [requestHeight, setRequestHeight] = useState<number | null>(null);
  const [requestBottom, setRequestBottom] = useState(0);
  const resizeStart = useRef<{ pointerY: number; height: number; bottom: number; edge: 'top' | 'bottom' } | null>(null);
  const widthResizeStart = useRef<{ pointerX: number; width: number; right: number; edge: 'left' | 'right' } | null>(null);
  const splitResizeStart = useRef<{ pointerX: number; split: number } | null>(null);
  const requestPanelRef = useRef<HTMLElement | null>(null);
  const maximumRequestHeight = () => Math.max(320, window.innerHeight - (window.desktop.platform === 'win' ? 64 : 16));
  const minimumRequestHeight = () => Math.min(360, maximumRequestHeight());
  const maximumRequestWidth = () => Math.max(320, window.innerWidth - 16);
  const minimumRequestWidth = () => Math.min(720, maximumRequestWidth());
  const availableRequestHeight = () => maximumRequestHeight() - requestBottom;
  const resizeRequest = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!resizeStart.current) return;
    const delta = event.clientY - resizeStart.current.pointerY;
    if (resizeStart.current.edge === 'top') {
      const next = resizeStart.current.height - delta;
      setRequestHeight(Math.min(availableRequestHeight(), Math.max(minimumRequestHeight(), next)));
      return;
    }
    const nextBottom = Math.min(
      maximumRequestHeight() - minimumRequestHeight(),
      Math.max(0, resizeStart.current.bottom - delta),
    );
    const appliedDelta = resizeStart.current.bottom - nextBottom;
    setRequestBottom(nextBottom);
    setRequestHeight(Math.min(maximumRequestHeight() - nextBottom,
      Math.max(minimumRequestHeight(), resizeStart.current.height + appliedDelta)));
  };
  const startRequestResize = (event: ReactPointerEvent<HTMLDivElement>, edge: 'top' | 'bottom') => {
    event.preventDefault();
    const panel = requestPanelRef.current;
    if (!panel) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeStart.current = { pointerY: event.clientY, height: panel.getBoundingClientRect().height, bottom: requestBottom, edge };
  };
  const resizeRequestWidth = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!widthResizeStart.current) return;
    const delta = event.clientX - widthResizeStart.current.pointerX;
    const { edge, width, right } = widthResizeStart.current;
    if (edge === 'left') {
      setRequestWidth(Math.min(maximumRequestWidth() - right, Math.max(minimumRequestWidth(), width - delta)));
      return;
    }
    const nextWidth = Math.min(maximumRequestWidth(), Math.max(minimumRequestWidth(), width + delta));
    setRequestWidth(nextWidth);
    setRequestRight(Math.max(0, right - (nextWidth - width)));
  };
  const startRequestWidthResize = (event: ReactPointerEvent<HTMLDivElement>, edge: 'left' | 'right') => {
    event.preventDefault();
    const panel = requestPanelRef.current;
    if (!panel) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    widthResizeStart.current = { pointerX: event.clientX, width: panel.getBoundingClientRect().width, right: requestRight, edge };
  };
  const resizeRequestSplit = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!splitResizeStart.current) return;
    const panelWidth = requestPanelRef.current?.getBoundingClientRect().width ?? 960;
    const usableWidth = Math.max(1, panelWidth - 10);
    const deltaPercent = ((event.clientX - splitResizeStart.current.pointerX) / usableWidth) * 100;
    const minPercent = Math.min(42, Math.max(28, (320 / usableWidth) * 100));
    setRequestSplit(Math.min(100 - minPercent, Math.max(minPercent, splitResizeStart.current.split + deltaPercent)));
  };
  const startRequestSplitResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    splitResizeStart.current = { pointerX: event.clientX, split: requestSplit };
  };
  const copyText = async (value: string, kind: 'response' | 'curl') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopyState(kind);
      window.setTimeout(() => setCopyState('idle'), 1800);
    } catch {
      setCopyState('idle');
    }
  };
  const generateToken = async () => {
    if (!useAccessToken) return;
    const tokenType = tokenTypes.find((item) => item.id === selectedTokenTypeId);
    if (!tokenType) return;
    if (!environment) {
      setTokenStatus('Choose an environment before generating a token.');
      return;
    }
    setGeneratingToken(true);
    setTokenStatus('');
    try {
      const result = record(await window.desktop.fetchToken({
        tokenTypeId: tokenType.id,
        environmentId: environment.environmentId || environment.id,
        url: tokenType.url,
        method: tokenType.method || 'POST',
        headers: tokenType.headers,
        contentType: tokenType.contentType,
        body: tokenType.body,
        tokenField: tokenType.tokenField,
        auth: tokenType.auth,
        basic: tokenType.basic,
        bearer: token,
        confirmWrite: true,
        confirmInsecure: tokenType.url?.startsWith('http:')
          && ['bearer', 'basic'].includes(tokenType.auth || 'none')
          && window.confirm('This token request sends authentication over unencrypted HTTP. Continue only if you trust this exact address.'),
        acceptIncomplete: false,
      }));
      const problems = arrayOf<string>(result.problems);
      if (result.ok !== true) {
        setTokenStatus(problems[0] || 'The token could not be generated.');
      } else if (typeof result.token === 'string') {
        onToken(result.token);
        setTokenStatus(`Token generated successfully · ${String(result.tokenLength || result.token.length)} characters`);
      }
    } catch (error) {
      setTokenStatus(errorMessage(error));
    } finally {
      setGeneratingToken(false);
    }
  };
  const copyToken = async () => {
    if (!token) return;
    try {
      await navigator.clipboard.writeText(token);
      setTokenStatus('Access token copied.');
    } catch {
      setTokenStatus('The access token could not be copied.');
    }
  };

  return (
    <div className="request-scrim" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section
        ref={requestPanelRef}
        className="request-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="request-title"
        style={{
          ...(requestWidth === null ? {} : { width: `${requestWidth}px` }),
          ...(requestRight > 0 ? { marginRight: `${requestRight}px` } : {}),
          ...(requestHeight === null ? {} : { height: `${requestHeight}px` }),
          ...(requestBottom > 0 ? { marginBottom: `${requestBottom}px` } : {}),
        }}
      >
        <div
          className="request-width-resizer request-width-resizer-left"
          role="separator"
          aria-label="Resize request builder from left"
          aria-orientation="vertical"
          tabIndex={0}
          onPointerDown={(event) => startRequestWidthResize(event, 'left')}
          onPointerMove={resizeRequestWidth}
          onPointerUp={() => { widthResizeStart.current = null; }}
          onPointerCancel={() => { widthResizeStart.current = null; }}
          onDoubleClick={() => { setRequestWidth(null); setRequestRight(0); }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const current = requestPanelRef.current?.getBoundingClientRect().width ?? 960;
            setRequestWidth(Math.min(maximumRequestWidth(), Math.max(minimumRequestWidth(), current + (event.key === 'ArrowLeft' ? 32 : -32))));
          }}
        />
        <div
          className="request-height-resizer"
          role="separator"
          aria-label="Resize request builder height"
          aria-orientation="horizontal"
          aria-valuemin={minimumRequestHeight()}
          aria-valuemax={availableRequestHeight()}
          aria-valuenow={requestHeight ?? Math.min(820, maximumRequestHeight())}
          tabIndex={0}
          onPointerDown={(event) => startRequestResize(event, 'top')}
          onPointerMove={resizeRequest}
          onPointerUp={() => { resizeStart.current = null; }}
          onPointerCancel={() => { resizeStart.current = null; }}
          onDoubleClick={() => { setRequestHeight(null); setRequestBottom(0); }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            const current = requestHeight ?? requestPanelRef.current?.getBoundingClientRect().height ?? 820;
            setRequestHeight(Math.min(availableRequestHeight(), Math.max(minimumRequestHeight(), current + (event.key === 'ArrowUp' ? 32 : -32))));
          }}
        ><span aria-hidden="true" /></div>
        <header className="request-header">
          <div><p className="breadcrumb">CATALOG <span>/</span> {operation.serviceName.toUpperCase()}</p><h2 id="request-title">Request builder</h2></div>
          <button className="request-close-button" type="button" aria-label="Close request" onClick={onClose}>
            <span>Close</span><span aria-hidden="true">×</span>
          </button>
        </header>
        <div className="request-url-row">
          <MethodBadge method={operation.httpMethod} />
          <code>{requestUrl}</code>
          <Button variant="primary" disabled={busy || !environment} onClick={onSend}>{busy ? 'Sending…' : 'Send'} <span className="send-shortcut">{sendShortcut}</span></Button>
        </div>
        <div className="request-context"><strong>{operation.summary || operation.pathTemplate}</strong><span>{operation.description || 'Review the inputs below before sending.'}</span></div>
        <div
          className="request-content"
          style={{ '--request-column': `${requestSplit}fr`, '--response-column': `${100 - requestSplit}fr` } as CSSProperties}
        >
          <section className="request-section">
            <div className="request-section-head">
              <div><h3>Request settings</h3><p>Values are used for this request only.</p></div>
              <div className="request-quick-actions">
                <button
                  type="button"
                  className={`request-favourite-button${isFavourite ? ' selected' : ''}`}
                  aria-pressed={isFavourite}
                  aria-label={isFavourite ? 'Remove from Favorites' : 'Add to Favorites'}
                  title={isFavourite ? 'Remove from Favorites' : 'Add to Favorites'}
                  onClick={onFavourite}
                >
                  <span aria-hidden="true">{isFavourite ? '★' : '☆'}</span>
                </button>
                <details className="request-action-menu" onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.currentTarget.open = false;
                    event.currentTarget.querySelector('summary')?.focus();
                  }
                }}>
                  <summary aria-label="More request actions" title="More request actions"><span aria-hidden="true">•••</span></summary>
                  <div className="request-action-menu-items" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      disabled={documentationBusy}
                      onClick={(event) => {
                        event.currentTarget.closest('details')?.removeAttribute('open');
                        onDocument();
                      }}
                    >
                      {documentationBusy ? 'Generating document…' : 'Generate document'}
                    </button>
                    <div className="overflow-divider" />
                    <button
                      type="button"
                      role="menuitem"
                      className="text-danger"
                      onClick={(event) => {
                        event.currentTarget.closest('details')?.removeAttribute('open');
                        onHide();
                      }}
                    >
                      Hide from catalog
                    </button>
                  </div>
                </details>
              </div>
            </div>
            <OperationCustomFields key={operation.operationId} operation={operation} definitions={customFields} onSave={onSaveCustomFields} />
            <Field label="Request builder document" hint="Paste or describe the request, then apply it to refresh recognized fields. Values are never sent automatically.">
              <AutoGrowTextarea
                className="request-document"
                rows={3}
                value={requestDocument}
                onChange={(event) => onRequestDocument(event.target.value)}
                placeholder="Describe the request and include any parameter values to use."
              />
            </Field>
            <div className="request-document-actions">
              <Button type="button" disabled={requestPlanningBusy || !requestDocument.trim()} onClick={onApplyRequestDocument}>
                {requestPlanningBusy ? 'Applying…' : 'Apply document'}
              </Button>
              <small>Uses local field recognition, with optional AI planning when enabled.</small>
            </div>
            <Field label="Environment">
              <select value={activeEnvironmentId} onChange={(event) => onEnvironment(event.target.value)}>
                <option value="">Choose an environment</option>
                {environments.filter((item) => item.enabled !== false).map((item) => <option value={item.id || item.environmentId} key={item.id || item.environmentId}>{item.name}{item.production ? ' · Production' : ''}</option>)}
              </select>
            </Field>
            {parameters.map((parameter) => (
              <Field key={`${parameter.in}-${parameter.name}`} label={parameter.name} required={parameter.required === true} hint={`${parameter.in} parameter${parameter.description ? ` · ${parameter.description}` : ''}`}>
                <input required={parameter.required === true} aria-required={parameter.required === true} value={values[parameter.name] || ''} onChange={(event) => onValues({ ...values, [parameter.name]: event.target.value })} placeholder={parameter.schema?.type || 'Enter a value'} />
              </Field>
            ))}
            <details
              className={`token-generator authentication-panel${useAccessToken ? ' authentication-enabled' : ''}`}
              open={authOpen}
              onToggle={(event) => setAuthOpen(event.currentTarget.open)}
            >
              <summary className="authentication-summary">
                <span className="authentication-icon" aria-hidden="true">{useAccessToken ? '◆' : '◇'}</span>
                <span className="authentication-copy">
                  <strong>Authentication</strong>
                  <small>Secure credentials for this request only</small>
                </span>
                <span className={`authentication-state${useAccessToken ? ' enabled' : ''}`}>{useAccessToken ? 'Bearer' : 'None'}</span>
                <span className="authentication-chevron" aria-hidden="true">⌄</span>
              </summary>
              <div className="authentication-body">
                <div className="token-generator-controls authentication-controls">
                  <label className="authentication-control">
                    <span>Authentication type</span>
                    <select value={useAccessToken ? 'bearer' : 'none'} onChange={(event) => onUseAccessToken(event.target.value === 'bearer')}>
                      <option value="none">No authentication</option>
                      <option value="bearer">Bearer token</option>
                    </select>
                  </label>
                  <label className="authentication-control">
                    <span>Token source</span>
                    <select value={selectedTokenTypeId} onChange={(event) => setSelectedTokenTypeId(event.target.value)} disabled={!useAccessToken || tokenTypes.length === 0}>
                      <option value="">{tokenTypes.length ? 'Choose token type' : 'No token types configured'}</option>
                      {tokenTypes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                  </label>
                  <div className="authentication-generate">
                    <span aria-hidden="true">&nbsp;</span>
                    <Button type="button" onClick={() => { void generateToken(); }} disabled={!useAccessToken || !selectedTokenTypeId || !environment || generatingToken}>{generatingToken ? 'Generating…' : 'Generate token'}</Button>
                  </div>
                </div>
                {useAccessToken ? (
                  <label className="authentication-token-field">
                    <span>Access token</span>
                    <div className="token-input-row">
                      <input type="password" spellCheck={false} value={token} onChange={(event) => onToken(event.target.value)} autoComplete="off" placeholder="Paste an existing token or generate one above" />
                      <Button type="button" onClick={() => { void copyToken(); }} disabled={!token}>{tokenStatus === 'Access token copied.' ? 'Copied' : 'Copy'}</Button>
                    </div>
                  </label>
                ) : <small className="token-status neutral">Reqzen will not add an Authorization header.</small>}
                {tokenStatus && <small className={tokenStatus.toLowerCase().includes('successfully') || tokenStatus.toLowerCase().includes('copied') ? 'token-status success' : 'token-status'}>{tokenStatus}</small>}
              </div>
            </details>
            <Field label="Additional headers" hint="One header per line, in Name: value format.">
              <textarea rows={3} value={headers} onChange={(event) => onHeaders(event.target.value)} placeholder="Accept: application/json" />
            </Field>
            {(bodyMethod || body.mode !== 'none') && <RequestBodyEditor method={operation.httpMethod} operation={operation} body={body} onChange={onBody} headers={headers} onError={(message) => onNotify(message, 'error')} />}
            {collections.length > 0 && (
              <Field label="Add to collection"><select value="" onChange={(event) => { if (event.target.value) onAddToCollection(event.target.value); }}>
                <option value="">Choose a collection</option>{collections.map((collection) => <option key={collection.id} value={collection.id}>{collection.name}</option>)}
              </select></Field>
            )}
          </section>
          <div
            className="request-pane-resizer"
            role="separator"
            aria-label="Resize request and response panes"
            aria-orientation="vertical"
            aria-valuemin={28}
            aria-valuemax={72}
            aria-valuenow={Math.round(requestSplit)}
            tabIndex={0}
            onPointerDown={startRequestSplitResize}
            onPointerMove={resizeRequestSplit}
            onPointerUp={() => { splitResizeStart.current = null; }}
            onPointerCancel={() => { splitResizeStart.current = null; }}
            onDoubleClick={() => setRequestSplit(52)}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              event.preventDefault();
              setRequestSplit((split) => Math.min(72, Math.max(28, split + (event.key === 'ArrowRight' ? 2 : -2))));
            }}
          ><span aria-hidden="true" /></div>
          <section className="response-section" aria-live="polite">
            <div className="request-section-head response-section-title">
              <div>
                <h3>{selectedHistory ? 'Historical response' : 'Response'}</h3>
                <p>{selectedHistory
                  ? `${selectedHistory.operation.method} ${selectedHistory.operation.path} · ${new Date(selectedHistory.createdAt).toLocaleString()}`
                  : response?.restored
                    ? 'Last execution restored with the request details from this API.'
                    : 'Results are redacted before they are shown.'}</p>
              </div>
              <div className="response-heading-actions">
                {displayedResult && typeof displayedResult.status === 'number' && <span className={`response-status ${displayedResult.status >= 200 && displayedResult.status < 300 ? 'ok' : 'bad'}`}>{displayedResult.status} {displayedResult.status >= 200 && displayedResult.status < 300 ? 'OK' : 'Error'}</span>}
                <button ref={historyButtonRef} className="button button-secondary" type="button" onClick={() => setHistoryOpen((open) => !open)} aria-expanded={historyOpen}>History{historyTotal > 0 ? ` · ${historyTotal}` : ''}</button>
              </div>
            </div>
            {historyOpen && (
              <div className="request-history-panel">
                <div className="request-history-toolbar">
                  <label>Scope
                    <select value={historyScope} onChange={(event) => {
                      const next = event.target.value;
                      if (next === 'request' || next === 'workspace' || next === 'pinned' || next === 'all') setHistoryScope(next);
                      setHistoryPage(0);
                      setSelectedHistory(null);
                    }}>
                      <option value="request">This API</option><option value="workspace">Workspace</option><option value="pinned">Pinned</option><option value="all">All requests</option>
                    </select>
                  </label>
                  <button type="button" className="text-button" onClick={() => { void refreshHistory(); }} disabled={historyBusy}>{historyBusy ? 'Refreshing…' : 'Refresh'}</button>
                </div>
                <label className="history-search"><span className="sr-only">Search history</span><input type="search" value={historyQuery} onChange={(event) => { setHistoryQuery(event.target.value); setHistoryPage(0); }} placeholder="Search method, path, status, or environment" /></label>
                <div className="request-history-list" role="list" aria-label="Request history" onKeyDown={(event) => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.history-row'));
                  const index = buttons.indexOf(event.target as HTMLButtonElement);
                  if (index < 0) return;
                  event.preventDefault();
                  buttons[Math.max(0, Math.min(buttons.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
                }}>
                  {selectedHistory && <button type="button" className="history-current-button" onClick={() => setSelectedHistory(null)}><span>←</span> Back to current response</button>}
                  {historyEntries.length === 0 ? <div className="history-empty">No saved runs yet.</div> : historyEntries.map((entry) => {
                    const status = entry.response?.status;
                    const statusClass = status && status >= 200 && status < 300 ? 'ok' : 'bad';
                    return (
                      <div role="listitem" key={entry.id}><button
                        type="button"
                        className={`history-row ${selectedHistory?.id === entry.id ? 'selected' : ''}`}
                        aria-pressed={selectedHistory?.id === entry.id}
                        onClick={() => { void selectHistory(entry.id); }}
                      >
                        <span className={`history-status ${statusClass}`}>{status ?? 'Error'}</span>
                        <span className="history-row-copy">
                          <strong>{entry.operation.method} {entry.operation.path || entry.operation.summary || 'Request'}</strong>
                          <small>{new Date(entry.createdAt).toLocaleString()} · {entry.response?.durationMs ?? 0} ms{entry.environmentName ? ` · ${entry.environmentName}` : ''}</small>
                        </span>
                        {entry.pinned && <span title="Pinned" aria-label="Pinned">◆</span>}
                      </button></div>
                    );
                  })}
                </div>
                <nav className="history-pagination" aria-label="History pages">
                  <span>{historyTotal === 0 ? '0 results' : `${historyPage * 25 + 1}–${Math.min((historyPage + 1) * 25, historyTotal)} of ${historyTotal}`}</span>
                  <Button type="button" disabled={historyPage === 0 || historyBusy} onClick={() => setHistoryPage((page) => page - 1)}>Previous</Button>
                  <Button type="button" disabled={(historyPage + 1) * 25 >= historyTotal || historyBusy} onClick={() => setHistoryPage((page) => page + 1)}>Next</Button>
                </nav>
                <div className="history-actions">
                  <Button type="button" onClick={() => setHistoryClearTarget('request')}>Clear this API…</Button>
                  <Button type="button" onClick={() => setHistoryClearTarget('workspace')}>Clear workspace…</Button>
                </div>
                {historyClearTarget && (
                  <div className="history-export-confirm">
                    <p>Delete all {historyClearTarget === 'request' ? 'runs for this API in this workspace' : 'runs in this workspace'}, including pinned runs? This cannot be undone.</p>
                    <Button type="button" onClick={() => setHistoryClearTarget(null)}>Cancel</Button>
                    <Button type="button" variant="danger" onClick={() => {
                      const target = historyClearTarget;
                      void window.desktop.clearRequestHistory({
                        workspaceId, ...(target === 'request' ? { operationId: operation.operationId } : {}),
                      }).then((result) => {
                        const problem = resultError(result);
                        if (problem) throw new Error(problem);
                        setHistoryClearTarget(null);
                        setHistoryPage(0);
                        setSelectedHistory(null);
                        void refreshHistory();
                        onNotify('Request history cleared.', 'success');
                      }).catch((error: unknown) => setHistoryError(`Could not clear history: ${errorMessage(error)}`));
                    }}>Clear history</Button>
                  </div>
                )}
                {historyError && <p className="history-error" role="alert">{historyError}</p>}
              </div>
            )}
            {busy && <div className="response-running-banner"><span className="spinner" />Waiting for the server… Previous results remain below.</div>}
            {displayedResult ? (
                <div className="response-result">
                  {resultProblems.length > 0 && <div className="problem-list">{resultProblems.map((problem) => <p key={problem}>{problem}</p>)}</div>}
                  <div className="response-toolbar">
                    <div className="segmented-control compact-segments" role="group" aria-label="Response format">
                      <button type="button" className={responseView === 'raw' ? 'selected' : ''} onClick={() => setResponseView('raw')}>Raw</button>
                      <button type="button" disabled={formattedJson === null} className={responseView === 'json' ? 'selected' : ''} onClick={() => setResponseView('json')}>JSON pretty</button>
                      <button type="button" disabled={formattedXml === null} className={responseView === 'xml' ? 'selected' : ''} onClick={() => setResponseView('xml')}>XML pretty</button>
                    </div>
                    <Button type="button" onClick={() => { void copyText(displayedResponse, 'response'); }}>{copyState === 'response' ? 'Copied' : 'Copy response'}</Button>
                  </div>
                  {typeof displayedResult.durationMs === 'number' && <p className="response-meta">{displayedResult.durationMs} ms{typeof displayedResult.sizeBytes === 'number' ? ` · ${displayedResult.sizeBytes.toLocaleString()} bytes` : ''}</p>}
                  <pre className="response-body">{displayedResponse}</pre>
                  {(responseProperties.items.length > 0 || responseProperties.limited) && (
                    <details className="response-properties">
                      <summary>Reuse a response value</summary>
                      <div className="response-property-list">
                        {responseProperties.items.map((property) => (
                          <div className="response-property-row" key={property.path}>
                            <code>{property.path}{/token|secret|password|credential|api.?key/i.test(property.path) ? ' · sensitive' : ''}</code>
                            <span title={String(property.value)}>{String(property.value)}</span>
                            <div>
                              <button type="button" className="text-button" disabled={String(property.value).includes('[REDACTED]')} onClick={() => {
                                const text = typeof property.value === 'string' ? property.value : JSON.stringify(property.value);
                                void navigator.clipboard.writeText(text).then(() => setPropertyStatus('Value copied.'))
                                  .catch((error: unknown) => setPropertyStatus(`Could not copy value: ${errorMessage(error)}`));
                              }}>Copy</button>
                              <button type="button" className="text-button" disabled={String(property.value).includes('[REDACTED]')} onClick={() => setValueToUse(property)}>Use</button>
                            </div>
                            {responseProperties.limited && <p className="field-hint">Only the first response properties are shown here to keep the app responsive. The complete response remains above.</p>}
                          </div>
                        ))}
                      </div>
                      {propertyStatus && <p className="history-property-status" role="status">{propertyStatus}</p>}
                    </details>
                  )}
                  {selectedHistory && (
                    <div className="history-actions">
                      <Button type="button" disabled={!response} onClick={() => setCompareHistory((open) => !open)} aria-expanded={compareHistory}>{compareHistory ? 'Close comparison' : 'Compare with current'}</Button>
                      <Button type="button" onClick={() => setExportConfirm((open) => !open)} aria-expanded={exportConfirm}>Export…</Button>
                      <Button type="button" onClick={() => { void pinHistory(); }}>{selectedHistory.pinned ? 'Unpin' : 'Pin'}</Button>
                      <Button type="button" variant="danger" onClick={() => setDeleteConfirm((open) => !open)} aria-expanded={deleteConfirm}>Delete…</Button>
                    </div>
                  )}
                  {selectedHistory && deleteConfirm && (
                    <div className="history-export-confirm">
                      <p>Delete this saved run? This cannot be undone.</p>
                      <Button type="button" onClick={() => setDeleteConfirm(false)}>Cancel</Button>
                      <Button type="button" variant="danger" onClick={() => { setDeleteConfirm(false); void deleteHistory(); }}>Delete saved run</Button>
                    </div>
                  )}
                  {selectedHistory && exportConfirm && (
                    <div className="history-export-confirm">
                      <p>Exporting writes this response to a file. Redaction may miss private data; review the entry before sharing.</p>
                      <Button type="button" onClick={() => setExportConfirm(false)}>Cancel</Button>
                      <Button type="button" variant="primary" onClick={() => {
                        void window.desktop.exportRequestHistory(selectedHistory.id).then((value) => {
                          const result = record(value);
                          if (result.cancelled === true) return;
                          const problem = resultError(result);
                          if (problem) throw new Error(problem);
                          setExportConfirm(false);
                          onNotify('History exported.', 'success');
                        }).catch((error: unknown) => onNotify(`Could not export history: ${errorMessage(error)}`, 'error'));
                      }}>Choose file…</Button>
                    </div>
                  )}
                  {selectedHistory && compareHistory && response && (
                    <div className="history-comparison">
                      <div><strong>Historical</strong><pre>{rawResponse}</pre></div>
                      <div><strong>Current</strong><pre>{typeof response.body === 'string' ? response.body : JSON.stringify(response.body ?? response, null, 2)}</pre></div>
                    </div>
                  )}
                  {selectedHistory?.request ? (
                    <details className="stored-request-details">
                      <summary>Stored request</summary>
                      <pre>{JSON.stringify(selectedHistory.request, null, 2)}</pre>
                    </details>
                  ) : (
                    <>
                      <div className="curl-copy-panel">
                        <div><strong>cURL command</strong><small>Token values are represented as &lt;TOKEN&gt; for safety.</small></div>
                        <Button type="button" onClick={() => { void copyText(curlCommand, 'curl'); }}>{copyState === 'curl' ? 'Copied' : 'Copy cURL'}</Button>
                      </div>
                      <pre className="curl-preview">{curlCommand}</pre>
                    </>
                  )}
                </div>
              ) : busy ? <div className="response-placeholder"><span className="spinner" />Waiting for the server…</div>
                : <div className="response-placeholder"><span className="response-placeholder-icon">↗</span><strong>Ready when you are</strong><p>Review the request, then select Send.</p></div>}
          </section>
        </div>
        <div
          className="request-height-resizer request-height-resizer-bottom"
          role="separator"
          aria-label="Resize request builder height from bottom"
          aria-orientation="horizontal"
          aria-valuemin={minimumRequestHeight()}
          aria-valuemax={maximumRequestHeight() - requestBottom}
          aria-valuenow={requestHeight ?? Math.min(820, maximumRequestHeight())}
          tabIndex={0}
          onPointerDown={(event) => startRequestResize(event, 'bottom')}
          onPointerMove={resizeRequest}
          onPointerUp={() => { resizeStart.current = null; }}
          onPointerCancel={() => { resizeStart.current = null; }}
          onDoubleClick={() => { setRequestHeight(null); setRequestBottom(0); }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            const current = requestHeight ?? requestPanelRef.current?.getBoundingClientRect().height ?? 820;
            const requestedDelta = event.key === 'ArrowDown' ? 32 : -32;
            const nextBottom = Math.min(maximumRequestHeight() - minimumRequestHeight(), Math.max(0, requestBottom - requestedDelta));
            const appliedDelta = requestBottom - nextBottom;
            setRequestBottom(nextBottom);
            setRequestHeight(Math.min(maximumRequestHeight() - nextBottom,
              Math.max(minimumRequestHeight(), current + appliedDelta)));
          }}
        ><span aria-hidden="true" /></div>
        <div
          className="request-width-resizer request-width-resizer-right"
          role="separator"
          aria-label="Resize request builder from right"
          aria-orientation="vertical"
          tabIndex={0}
          onPointerDown={(event) => startRequestWidthResize(event, 'right')}
          onPointerMove={resizeRequestWidth}
          onPointerUp={() => { widthResizeStart.current = null; }}
          onPointerCancel={() => { widthResizeStart.current = null; }}
          onDoubleClick={() => { setRequestWidth(null); setRequestRight(0); }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const current = requestPanelRef.current?.getBoundingClientRect().width ?? 960;
            setRequestWidth(Math.min(maximumRequestWidth(), Math.max(minimumRequestWidth(), current + (event.key === 'ArrowRight' ? 32 : -32))));
          }}
        />
      </section>
      {valueToUse && (
        <UseResponseValueDialog
          sourcePath={valueToUse.path}
          sourceSegments={valueToUse.segments}
          sourceWorkspaceId={selectedHistory?.workspaceId ?? workspaceId}
          sourceOperationId={selectedHistory?.operationId ?? operation.operationId}
          environmentId={environment?.environmentId || environment?.id || ''}
          environmentName={environment?.name || ''}
          value={valueToUse.value}
          parameters={parameters.map((parameter) => parameter.name)}
          allowBody={bodyMethod}
          body={body.value}
          headers={headers}
          onValues={onValues}
          values={values}
          onBody={(value) => onBody({ ...body, mode: 'raw', value })}
          onHeaders={onHeaders}
          onVariablesSaved={onVariablesSaved}
          onNotify={onNotify}
          onClose={closeValueDialog}
        />
      )}
    </div>
  );
}

function UseResponseValueDialog({
  sourcePath,
  sourceSegments,
  sourceWorkspaceId,
  sourceOperationId,
  environmentId,
  environmentName,
  value,
  parameters,
  allowBody,
  body,
  headers,
  values,
  onValues,
  onBody,
  onHeaders,
  onVariablesSaved,
  onNotify,
  onClose,
}: {
  sourcePath: string;
  sourceSegments?: string[];
  sourceWorkspaceId: string;
  sourceOperationId: string;
  environmentId: string;
  environmentName: string;
  value: unknown;
  parameters: string[];
  allowBody: boolean;
  body: string;
  headers: string;
  values: Record<string, string>;
  onValues: (values: Record<string, string>) => void;
  onBody: (body: string) => void;
  onHeaders: (headers: string) => void;
  onVariablesSaved: (variables: Variable[]) => void;
  onNotify: (message: string, severity?: Severity) => void;
  onClose: () => void;
}) {
  const [target, setTarget] = useState<'parameter' | 'header' | 'body' | 'variable'>(parameters.length > 0 ? 'parameter' : allowBody ? 'body' : 'header');
  const [parameterName, setParameterName] = useState(parameters[0] || '');
  const [headerName, setHeaderName] = useState('');
  const [bodyPath, setBodyPath] = useState(sourcePath.split('.').pop() || sourcePath);
  const [variableName, setVariableName] = useState('');
  const [autoUpdate, setAutoUpdate] = useState(false);
  const [savingVariable, setSavingVariable] = useState(false);
  const [variableError, setVariableError] = useState('');
  const dialogRef = useRef<HTMLElement | null>(null);
  const printable = typeof value === 'string' ? value : JSON.stringify(value);
  const bodyPreview = target === 'body' ? setJsonProperty(body.trim() || '{}', bodyPath, value) : null;
  const canApply = target === 'parameter' ? !!parameterName : target === 'header' ? !!headerName.trim()
    : target === 'variable' ? !!variableName.trim() && !!environmentId && !!printable && !savingVariable
      : bodyPreview !== null;
  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.querySelector<HTMLElement>('select, input, button')?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        event.stopImmediatePropagation();
        if (!savingVariable) onClose();
      } else if (event.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'));
        if (focusable.length === 0) return;
        const index = focusable.indexOf(document.activeElement as HTMLElement);
        if (event.shiftKey && index <= 0) {
          event.preventDefault();
          focusable[focusable.length - 1].focus();
        } else if (!event.shiftKey && (index === focusable.length - 1 || index < 0)) {
          event.preventDefault();
          focusable[0].focus();
        }
      }
    };
    window.addEventListener('keydown', closeOnEscape, true);
    return () => {
      window.removeEventListener('keydown', closeOnEscape, true);
      previousFocus?.focus();
    };
  }, [onClose, savingVariable]);
  const apply = async () => {
    if (target === 'parameter' && parameterName) {
      onValues({ ...values, [parameterName]: printable });
    } else if (target === 'header' && headerName.trim()) {
      const next = headers.split(/\r?\n/).filter((line) => {
        const separator = line.indexOf(':');
        return separator <= 0 || line.slice(0, separator).trim().toLowerCase() !== headerName.trim().toLowerCase();
      });
      next.push(`${headerName.trim()}: ${printable}`);
      onHeaders(next.join('\n'));
    } else if (target === 'body' && bodyPreview !== null) {
      onBody(bodyPreview);
    } else if (target === 'variable') {
      if (['accessToken', 'access_token'].includes(variableName.trim())) {
        setVariableError('This name is reserved for the request access token.');
        return;
      }
      setSavingVariable(true);
      setVariableError('');
      try {
        const result = record(await window.desktop.saveVariable({
          name: variableName.trim(), value: '', byEnvironment: { [environmentId]: printable },
        }));
        const problem = resultError(result);
        if (problem) throw new Error(problem);
        const saved = arrayOf<Variable>(result.variables);
        onVariablesSaved(saved);
        const variable = saved.find((item) => item.name.toLowerCase() === variableName.trim().toLowerCase());
        if (!variable) throw new Error('The saved variable could not be found.');
        if (autoUpdate && sourceSegments) {
          try {
            const mappingResult = record(await window.desktop.saveResponseMapping({
              workspaceId: sourceWorkspaceId, operationId: sourceOperationId, variableId: variable.id,
              environmentId, segments: sourceSegments,
            }));
            const mappingProblem = resultError(mappingResult);
            if (mappingProblem) throw new Error(mappingProblem);
          } catch (error) {
            onNotify(`Variable saved, but automatic updates were not configured: ${errorMessage(error)}`, 'error');
            onClose();
            return;
          }
        }
        onNotify(autoUpdate ? 'Variable saved with automatic updates.' : 'Variable saved.', 'success');
      } catch (error) {
        setVariableError(errorMessage(error));
        setSavingVariable(false);
        return;
      }
    }
    onClose();
  };
  return (
    <div className="response-value-scrim" role="presentation" onMouseDown={(event) => { if (!savingVariable && event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} className="response-value-dialog" role="dialog" aria-modal="true" aria-labelledby="response-value-title">
        <div className="request-section-head">
          <div><h3 id="response-value-title">Use response value</h3><p>{sourcePath}</p></div>
          <button type="button" className="icon-button" onClick={onClose} disabled={savingVariable} aria-label="Close">×</button>
        </div>
        <div className="response-value-source"><span>Value</span><code>{printable}</code></div>
        <Field label="Insert into">
          <select value={target} onChange={(event) => setTarget(event.target.value as typeof target)}>
            <option value="parameter" disabled={parameters.length === 0}>Request parameter</option>
            <option value="header">Request header</option>
            <option value="body" disabled={!allowBody}>JSON body property</option>
            <option value="variable">New variable</option>
          </select>
        </Field>
        {target === 'parameter' && <Field label="Parameter"><select value={parameterName} onChange={(event) => setParameterName(event.target.value)}>{parameters.map((name) => <option key={name} value={name}>{name}</option>)}</select></Field>}
        {target === 'header' && <Field label="Header name"><input value={headerName} onChange={(event) => setHeaderName(event.target.value)} placeholder="X-Order-Id" /></Field>}
        {target === 'body' && <Field label="JSON path" hint="Existing nested paths are updated; missing objects are created."><input value={bodyPath} onChange={(event) => setBodyPath(event.target.value)} placeholder="order.id" /></Field>}
        {target === 'variable' && (
          <>
            <Field label="Variable name" hint={`Stored locally for ${environmentName || 'the selected environment'}. Values are not encrypted.`}><input value={variableName} onChange={(event) => setVariableName(event.target.value)} placeholder="orderId" /></Field>
            {!environmentId && <p className="field-error">Choose an environment in the request first.</p>}
            <label className="check-row"><input type="checkbox" checked={autoUpdate} disabled={!sourceSegments?.length || !['string', 'number', 'boolean'].includes(typeof value)} onChange={(event) => setAutoUpdate(event.target.checked)} /><span><strong>Update after this API succeeds</strong><small>Only for {environmentName || 'the selected environment'}. Requests are never sent automatically. Sensitive, null, and XML properties cannot be mapped.</small></span></label>
            {variableError && <p className="field-error" role="alert">{variableError}</p>}
          </>
        )}
        {target === 'body' && bodyPreview === null && <p className="field-error">The current body must be valid JSON and the target must be an object path.</p>}
        <div className="response-value-preview">
          <span>Preview</span>
          <code>{target === 'parameter' ? `${parameterName} = ${printable}` : target === 'header' ? `${headerName || 'Header'}: ${printable}` : target === 'variable' ? `{{${variableName || 'variable'}}} = ${printable}` : bodyPreview || 'Invalid JSON body'}</code>
        </div>
        <div className="dialog-actions"><Button type="button" onClick={onClose} disabled={savingVariable}>Cancel</Button><Button type="button" variant="primary" disabled={!canApply} onClick={() => { void apply(); }}>{savingVariable ? 'Saving…' : target === 'variable' ? 'Save variable' : 'Insert value'}</Button></div>
      </section>
    </div>
  );
}

type MergeRow = {
  index: number;
  key: string;
  category: 'new' | 'existing' | 'changed' | 'collision';
  identity: { method: string; path: string; serviceName: string; version: string };
  operation: Operation;
  destinationOperation: Operation | null;
};

function SnapshotMergeDialog({
  snapshots,
  initialDestinationId,
  onClose,
  onMerged,
}: {
  snapshots: WorkspaceSnapshot[];
  initialDestinationId: string;
  onClose: () => void;
  onMerged: (destinationId: string) => Promise<void>;
}) {
  const [sourceId, setSourceId] = useState('');
  const [destinationId, setDestinationId] = useState(initialDestinationId);
  const [strategy, setStrategy] = useState<'all' | 'differences' | 'selected'>('differences');
  const [rows, setRows] = useState<MergeRow[]>([]);
  const [actions, setActions] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const applyStrategy = (next: typeof strategy, compared: MergeRow[] = rows) => {
    setStrategy(next);
    setActions(Object.fromEntries(compared.map((row) => [row.index,
      row.category === 'new' && next !== 'selected' ? 'add'
        : row.category === 'changed' && next === 'all' ? 'update' : 'skip',
    ])));
  };
  const compare = async () => {
    setBusy(true);
    setError('');
    setRows([]);
    try {
      const result = record(await window.desktop.compareSnapshots({ sourceId, destinationId }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      const compared = arrayOf<MergeRow>(result.results);
      setRows(compared);
      applyStrategy(strategy, compared);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };
  const selectedCount = Object.values(actions).filter((action) => action !== 'skip').length;
  const merge = async () => {
    setBusy(true);
    setError('');
    try {
      const result = record(await window.desktop.mergeSnapshots({
        sourceId,
        destinationId,
        actions: rows.map((row) => ({ index: row.index, action: actions[row.index] || 'skip' })),
      }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      await onMerged(destinationId);
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  };
  const categories = ['new', 'existing', 'changed', 'collision'];
  return (
    <Dialog title="Merge snapshots" detail="Compare APIs, review every add or update, then commit to the destination. The source remains unchanged." onClose={busy ? () => {} : onClose} className="wide-dialog">
      <div className="snapshot-merge">
        <div className="form-grid">
          <Field label="Source snapshot">
            <select value={sourceId} disabled={busy} onChange={(event) => { setSourceId(event.target.value); setRows([]); }}>
              <option value="">Choose source</option>
              {snapshots.map((item) => <option value={item.id} key={item.id} disabled={item.id === destinationId}>{item.name}</option>)}
            </select>
          </Field>
          <Field label="Destination snapshot">
            <select value={destinationId} disabled={busy} onChange={(event) => { setDestinationId(event.target.value); setRows([]); }}>
              <option value="">Choose destination</option>
              {snapshots.map((item) => <option value={item.id} key={item.id} disabled={item.id === sourceId}>{item.name}</option>)}
            </select>
          </Field>
        </div>
        <div className="merge-strategies" role="radiogroup" aria-label="Merge strategy">
          {([
            ['differences', 'Merge only differences', 'Add APIs missing from the destination.'],
            ['all', 'Merge all', 'Add missing APIs and explicitly update changed definitions.'],
            ['selected', 'Select APIs', 'Choose Add, Update, or Skip for each result.'],
          ] as const).map(([id, title, description]) => (
            <button type="button" role="radio" aria-checked={strategy === id} className={strategy === id ? 'selected' : ''} key={id} onClick={() => applyStrategy(id)}>
              <strong>{title}</strong><small>{description}</small>
            </button>
          ))}
        </div>
        <div className="button-row">
          <Button disabled={!sourceId || !destinationId || sourceId === destinationId || busy} onClick={() => { void compare(); }}>{busy && rows.length === 0 ? 'Comparing…' : 'Compare APIs'}</Button>
        </div>
        {error && <p className="field-error" role="alert">{error}</p>}
        {rows.length > 0 && (
          <div className="merge-review">
            <div className="merge-counts">
              {categories.map((category) => <span key={category}><b>{rows.filter((row) => row.category === category).length}</b>{category}</span>)}
              <span><b>{selectedCount}</b>selected</span>
            </div>
            <div className="merge-table" role="table" aria-label="Snapshot API comparison">
              {rows.map((row) => (
                <div className="merge-row" role="row" key={`${row.key}-${row.index}`}>
                  <MethodBadge method={row.identity.method} />
                  <code>{row.identity.path}</code>
                  <span>{row.identity.serviceName}</span>
                  <span className={`merge-category ${row.category}`}>{row.category}</span>
                  <select
                    aria-label={`Action for ${row.identity.method} ${row.identity.path}`}
                    value={actions[row.index] || 'skip'}
                    disabled={strategy !== 'selected' || row.category === 'existing' || row.category === 'collision'}
                    onChange={(event) => setActions((current) => ({ ...current, [row.index]: event.target.value }))}
                  >
                    <option value="skip">Skip</option>
                    {row.category === 'new' && <option value="add">Add</option>}
                    {row.category === 'changed' && <option value="update">Update</option>}
                  </select>
                </div>
              ))}
            </div>
            <p className="privacy-note">Changed APIs are never overwritten silently. Collisions must be resolved in the source or destination before merging.</p>
          </div>
        )}
        <div className="dialog-actions">
          <Button disabled={busy} onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || rows.length === 0 || selectedCount === 0} onClick={() => { void merge(); }}>
            {busy ? 'Merging…' : `Merge ${selectedCount} change${selectedCount === 1 ? '' : 's'}`}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

function Collections({
  library,
  activeTab,
  onTab,
  customRequests,
  operations,
  recentApis,
  onOpenRecent,
  onHideRecent,
  onClearRecent,
  onCreate,
  onNewRequest,
  onOpen,
  onNotify,
  onBrowseCatalog,
  onImportedLibrary,
  onEditSavedRequest,
  onDuplicateSavedRequest,
  onDeleteSavedRequest,
  onRemoveFavourite,
  onRemoveCollectionItem,
  onDeleteCollection,
  onUnhideApi,
}: {
  library: Library;
  activeTab: LibraryTab;
  onTab: (tab: LibraryTab) => void;
  customRequests: Array<Record<string, unknown>>;
  operations: Operation[];
  recentApis: RecentApi[];
  onOpenRecent: (item: RecentApi) => void;
  onHideRecent: (key: string) => void;
  onClearRecent: () => Promise<void>;
  onCreate: () => void;
  onNewRequest: () => void;
  onOpen: (operation: Operation) => void;
  onNotify: (message: string, severity?: Severity) => void;
  onBrowseCatalog: () => void;
  onImportedLibrary: (library: Library) => void;
  onEditSavedRequest: (item: Record<string, unknown>) => void;
  onDuplicateSavedRequest: (item: Record<string, unknown>) => void;
  onDeleteSavedRequest: (item: Record<string, unknown>) => Promise<boolean>;
  onRemoveFavourite: (item: LibraryItem) => void;
  onRemoveCollectionItem: (collectionId: string, item: LibraryItem) => void;
  onDeleteCollection: (collectionId: string) => Promise<boolean>;
  onUnhideApi: (item: LibraryItem) => void;
}) {
  const desktop = window.desktop;
  const [importing, setImporting] = useState(false);
  const [collectionToDelete, setCollectionToDelete] = useState<Library['collections'][number] | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [savedRequestToDelete, setSavedRequestToDelete] = useState<Record<string, unknown> | null>(null);
  const [clearRecentConfirm, setClearRecentConfirm] = useState(false);
  const [query, setQuery] = useState('');
  const importCollection = async () => {
    setImporting(true);
    try {
      const result = record(await desktop.importCollection());
      const problem = resultError(result);
      if (problem) {
        if (!record(result).cancelled) onNotify(problem, 'error');
      } else {
        const imported = record(result.library);
        onImportedLibrary({
          favourites: arrayOf<LibraryItem>(imported.favourites),
          collections: arrayOf<Library['collections'][number]>(imported.collections),
          hiddenApis: arrayOf<LibraryItem>(imported.hiddenApis),
        });
        onNotify('Collection imported.', 'success');
      }
    } catch (error) {
      onNotify(`Could not import collection: ${errorMessage(error)}`, 'error');
    } finally {
      setImporting(false);
    }
  };
  const exportCollection = async (collectionId: string, kind: 'app' | 'postman') => {
    try {
      const result = record(await desktop.exportCollection({ collectionId, kind }));
      const problem = resultError(result);
      if (problem && !result.cancelled) onNotify(problem, 'error');
      else if (!problem) onNotify('Collection exported.', 'success');
    } catch (error) {
      onNotify(`Could not export collection: ${errorMessage(error)}`, 'error');
    }
  };
  const normalizedQuery = query.trim().toLowerCase();
  const operationFor = (item: LibraryItem) => operations.find((operation) =>
    sameLibraryItem(libraryItem(operation), item));
  const favorites = library.favourites.filter((item) =>
    `${item.httpMethod} ${item.pathTemplate} ${item.serviceName} ${item.summary}`.toLowerCase().includes(normalizedQuery));
  const collections = library.collections.filter((collection) =>
    `${collection.name} ${collection.items.map((item) => `${item.httpMethod} ${item.pathTemplate} ${item.serviceName}`).join(' ')}`
      .toLowerCase().includes(normalizedQuery));
  const hiddenApis = library.hiddenApis.filter((item) =>
    `${item.httpMethod} ${item.pathTemplate} ${item.serviceName}`.toLowerCase().includes(normalizedQuery));
  const savedRequests = customRequests.filter((item) =>
    `${item.name || ''} ${item.method || ''} ${item.url || ''}`.toLowerCase().includes(normalizedQuery));
  const tabs: Array<{ id: LibraryTab; label: string; count: number }> = [
    { id: 'collections', label: 'Collections', count: library.collections.length },
    { id: 'favorites', label: 'Favorites', count: library.favourites.length },
    { id: 'recent', label: 'Recent APIs', count: recentApis.length },
    { id: 'saved-requests', label: 'Saved requests', count: customRequests.length },
    { id: 'hidden-apis', label: 'Hidden APIs', count: library.hiddenApis.length },
  ];
  return (
    <div className="settings-page collections-page">
      <div className="page-heading">
        <div><p className="breadcrumb">WORKSPACE <span>/</span> LIBRARY</p><h1>Library</h1><p className="page-description">Keep useful APIs and requests organized and within reach.</p></div>
        <div className="page-actions">
          {activeTab === 'collections' && <Button onClick={() => { void importCollection(); }} disabled={importing}>Import collection</Button>}
          {activeTab === 'collections' && <Button variant="primary" onClick={onCreate}>＋ New collection</Button>}
          {activeTab === 'favorites' && <Button variant="primary" onClick={onBrowseCatalog}>Browse APIs</Button>}
          {activeTab === 'recent' && recentApis.length > 0 && <Button onClick={() => setClearRecentConfirm(true)}>Clear history</Button>}
          {activeTab === 'saved-requests' && <Button variant="primary" onClick={onNewRequest}>＋ New request</Button>}
          {activeTab === 'hidden-apis' && <Button onClick={onBrowseCatalog}>Review catalog</Button>}
        </div>
      </div>
      <div className="library-tabs" role="tablist" aria-label="Library sections">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            id={`library-tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            aria-controls={`library-panel-${tab.id}`}
            className={activeTab === tab.id ? 'selected' : ''}
            onClick={() => { onTab(tab.id); setQuery(''); }}
          >{tab.label}<span>{tab.count}</span></button>
        ))}
      </div>
      <div className="library-search">
        <span aria-hidden="true">⌕</span>
        <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} aria-label={`Search ${tabs.find((tab) => tab.id === activeTab)?.label || 'Library'}`} placeholder="Search this library section…" />
        {query && <button type="button" aria-label="Clear library search" onClick={() => setQuery('')}>×</button>}
      </div>
      <div className="collection-content library-panel" role="tabpanel" id={`library-panel-${activeTab}`} aria-labelledby={`library-tab-${activeTab}`}>
        {activeTab === 'collections' && (
          collections.length ? collections.map((collection) => (
            <div className="collection-card" key={collection.id}>
              <div className="card-title-row"><div><h2>{collection.name}</h2><p>{collection.items.length} APIs</p></div>
                <details className="library-item-actions">
                  <summary aria-label={`Actions for ${collection.name}`}>•••</summary>
                  <div className="library-item-actions-menu">
                    <button type="button" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); void exportCollection(collection.id, 'app'); }}>Export Reqzen</button>
                    <button type="button" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); void exportCollection(collection.id, 'postman'); }}>Export Postman</button>
                    <div className="overflow-divider" />
                    <button type="button" className="text-danger" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); setCollectionToDelete(collection); }}>Delete collection</button>
                  </div>
                </details>
              </div>
              {collection.items.map((item) => {
                const operation = operationFor(item);
                return <div key={item.operationId} className="saved-item"><button type="button" className="saved-item-main" onClick={() => operation && onOpen(operation)}><MethodBadge method={item.httpMethod} /><code>{item.pathTemplate}</code><span>{item.serviceName}</span><b>→</b></button><button type="button" className="icon-button remove-saved-button" aria-label={`Remove ${item.pathTemplate} from ${collection.name}`} onClick={() => onRemoveCollectionItem(collection.id, item)}>×</button></div>;
              })}
            </div>
          )) : <EmptyState title={query ? 'No matching collections' : 'Start a collection'} text={query ? 'Try another name, path, method, or service.' : 'Group related APIs together for a repeatable workflow.'} action={!query ? <Button onClick={onCreate}>Create collection</Button> : undefined} />
        )}
        {activeTab === 'favorites' && (
          favorites.length ? <div className="saved-items">{favorites.map((item) => {
            const operation = operationFor(item);
            return <div key={`${item.httpMethod} ${item.serviceName} ${item.pathTemplate}`} className="saved-item"><button type="button" className="saved-item-main" disabled={!operation} onClick={() => operation && onOpen(operation)}><MethodBadge method={item.httpMethod} /><code>{item.pathTemplate}</code><span>{item.serviceName}</span><b>→</b></button><button type="button" className="icon-button remove-saved-button" aria-label={`Remove ${item.pathTemplate} from Favorites`} title="Remove from Favorites" onClick={() => onRemoveFavourite(item)}>×</button></div>;
          })}</div> : <EmptyState title={query ? 'No matching favorites' : 'No favorites yet'} text={query ? 'Try a different path, method, or service.' : 'Open an API and select Add to Favorites for quick access.'} action={!query ? <Button onClick={onBrowseCatalog}>Browse APIs</Button> : undefined} />
        )}
        {activeTab === 'recent' && (
          recentApis.filter((item) =>
            `${item.operation.method} ${item.operation.path} ${item.operation.serviceName} ${item.snapshotName}`.toLowerCase().includes(normalizedQuery)
          ).length ? <div className="saved-items">{recentApis.filter((item) =>
            `${item.operation.method} ${item.operation.path} ${item.operation.serviceName} ${item.snapshotName}`.toLowerCase().includes(normalizedQuery)
          ).map((item) => (
            <div className="saved-item recent-api-row" key={item.key}>
              <button type="button" className="saved-item-main" disabled={!item.available} onClick={() => onOpenRecent(item)}>
                <MethodBadge method={item.operation.method} />
                <code>{item.operation.path}</code>
                <span>{item.snapshotName} · {item.status === null ? item.outcome : `HTTP ${item.status}`}</span>
                <small>{new Date(item.createdAt).toLocaleString()}</small>
                <b>→</b>
              </button>
              <button type="button" className="icon-button remove-saved-button" aria-label={`Remove ${item.operation.path} from Recent APIs`} onClick={() => onHideRecent(item.key)}>×</button>
            </div>
          ))}</div> : <EmptyState title={query ? 'No matching recent APIs' : 'No recent APIs yet'} text={query ? 'Try another method, path, service, or snapshot.' : 'Execute an API and its latest result will appear here.'} action={!query ? <Button onClick={onBrowseCatalog}>Browse APIs</Button> : undefined} />
        )}
        {activeTab === 'hidden-apis' && (
          hiddenApis.length ? <div className="saved-items">{hiddenApis.map((item) => (
            <div className="saved-item hidden-api-item" key={`${item.httpMethod} ${item.serviceName} ${item.contractVersion} ${item.pathTemplate}`}>
              <MethodBadge method={item.httpMethod} />
              <code>{item.pathTemplate}</code>
              <span>{item.serviceName}</span>
              <button type="button" className="text-button" onClick={() => onUnhideApi(item)} aria-label={`Remove ${item.pathTemplate} from hidden APIs`}>Unhide</button>
            </div>
          ))}</div> : <EmptyState title={query ? 'No matching hidden APIs' : 'No hidden APIs'} text={query ? 'Try a different path, method, or service.' : 'Hide an API from its request builder to remove it from your catalog. You can restore it here at any time.'} />
        )}
        {activeTab === 'saved-requests' && (
          savedRequests.length ? savedRequests.map((item, index) => (
            <div className="saved-item saved-request" key={String(item.id || index)}>
              <button type="button" className="saved-item-main" onClick={() => onEditSavedRequest(item)}>
                <MethodBadge method={String(item.method || 'GET')} /><span className="saved-request-name">{String(item.name || 'Request')}</span><code>{String(item.url || '')}</code><b>→</b>
              </button>
              <details className="library-item-actions saved-request-actions">
                <summary aria-label={`Actions for ${String(item.name || 'request')}`}>•••</summary>
                <div className="library-item-actions-menu">
                  <button type="button" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onEditSavedRequest(item); }}>Edit</button>
                  <button type="button" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); onDuplicateSavedRequest(item); }}>Duplicate</button>
                  <div className="overflow-divider" />
                  <button type="button" className="text-danger" onClick={(event) => { event.currentTarget.closest('details')?.removeAttribute('open'); setSavedRequestToDelete(item); }}>Delete</button>
                </div>
              </details>
            </div>
          )) : <EmptyState title={query ? 'No matching saved requests' : 'No saved requests'} text={query ? 'Try another request name, method, or address.' : 'Create a standalone request and save it for future use.'} action={!query ? <Button onClick={onNewRequest}>New request</Button> : undefined} />
        )}
        {activeTab === 'collections' && library.collections.length > 0 && <p className="privacy-note">Exports contain API identities and request templates, not access tokens or environment values.</p>}
      </div>
      {collectionToDelete && (
        <Dialog
          title="Delete this collection?"
          detail={`“${collectionToDelete.name}” and all ${collectionToDelete.items.length} API${collectionToDelete.items.length === 1 ? '' : 's'} in it will be deleted. This cannot be undone. Favorites and catalog APIs will not be affected.`}
          onClose={() => { if (!deleting) setCollectionToDelete(null); }}
        >
          <div className="dialog-actions">
            <Button onClick={() => setCollectionToDelete(null)} disabled={deleting}>Cancel</Button>
            <Button
              variant="danger"
              disabled={deleting}
              onClick={() => {
                setDeleting(true);
                void onDeleteCollection(collectionToDelete.id)
                  .then((deleted) => { if (deleted) setCollectionToDelete(null); })
                  .finally(() => setDeleting(false));
              }}
            >{deleting ? 'Deleting…' : 'Delete collection'}</Button>
          </div>
        </Dialog>
      )}
      {savedRequestToDelete && (
        <Dialog
          title="Delete this saved request?"
          detail={`“${String(savedRequestToDelete.name || 'This request')}” will be permanently removed from your Library.`}
          onClose={() => { if (!deleting) setSavedRequestToDelete(null); }}
        >
          <div className="dialog-actions">
            <Button disabled={deleting} onClick={() => setSavedRequestToDelete(null)}>Cancel</Button>
            <Button variant="danger" disabled={deleting} onClick={() => {
              setDeleting(true);
              void onDeleteSavedRequest(savedRequestToDelete)
                .then((deleted) => { if (deleted) setSavedRequestToDelete(null); })
                .finally(() => setDeleting(false));
            }}>{deleting ? 'Deleting…' : 'Delete request'}</Button>
          </div>
        </Dialog>
      )}
      {clearRecentConfirm && (
        <Dialog
          title="Clear Recent APIs?"
          detail="This removes the global Recent APIs index. Existing per-API execution history and request details remain available."
          onClose={() => { if (!deleting) setClearRecentConfirm(false); }}
        >
          <div className="dialog-actions">
            <Button disabled={deleting} onClick={() => setClearRecentConfirm(false)}>Cancel</Button>
            <Button variant="danger" disabled={deleting} onClick={() => {
              setDeleting(true);
              void onClearRecent()
                .then(() => setClearRecentConfirm(false))
                .catch((error: unknown) => onNotify(errorMessage(error), 'error'))
                .finally(() => setDeleting(false));
            }}>{deleting ? 'Clearing…' : 'Clear history'}</Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function EmptyState({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-icon">▤</span><strong>{title}</strong><p>{text}</p>{action}</div>;
}

function DocumentationProgress({ job }: { job: Record<string, unknown> }) {
  const state = String(job.state || 'idle');
  const total = Number(job.total || 0);
  const done = Math.min(Number(job.done || 0), total);
  const percentage = total > 0 ? Math.round((done / total) * 100) : 0;
  if (state === 'idle' && total === 0) return null;
  return (
    <section className={`documentation-progress documentation-progress-${state}`} aria-live="polite">
      <div className="documentation-progress-head">
        <strong>{state === 'running' ? 'Generating documentation' : state === 'done' ? 'Documentation complete' : state === 'failed' ? 'Documentation failed' : state === 'stopped' ? 'Documentation stopped' : 'Documentation status'}</strong>
        <span>{done} / {total} · {percentage}%</span>
      </div>
      <div className="documentation-progress-bar" role="progressbar" aria-label="Documentation progress" aria-valuemin={0} aria-valuemax={Math.max(total, 1)} aria-valuenow={done}>
        <span style={{ width: `${percentage}%` }} />
      </div>
      {job.reason ? <p>{String(job.reason)}</p> : null}
      <small>{Number(job.fromModel || 0)} AI-written · {Number(job.factual || 0)} factual</small>
    </section>
  );
}

function Settings({
  section,
  onSection,
  preferences,
  onPreferences,
  services,
  incompleteOperations,
  environments,
  variables,
  confirmations,
  onAddEnvironment,
  onEditEnvironment,
  onDeleteEnvironment,
  onReorderEnvironments,
  onAddVariable,
  onEditVariable,
  onDeleteVariable,
  onConfirmation,
  docsSettings,
  aiKey,
  onAiKey,
  aiStatus,
  onSaveAi,
  onTestAi,
  tokenTypes,
  onAddToken,
  onEditToken,
  onDeleteToken,
  scanRulesText,
  onScanRulesText,
  onSaveScanRules,
  onResetScanRules,
  docJob,
  documentationMode,
  onDocumentationMode,
  keptClones,
  onDeleteClone,
  onScanClone,
  onStopDocs,
  onGenerateDocs,
  hasSnapshot,
  onCopyExternalPrompt,
  onExportExternalCatalog,
  onImportExternalSnapshot,
  busy,
}: {
  section: SettingsSection;
  onSection: (section: SettingsSection) => void;
  preferences: Preferences;
  onPreferences: (patch: Partial<Preferences>) => void;
  services: Service[];
  incompleteOperations: Operation[];
  environments: Environment[];
  variables: Variable[];
  confirmations: Array<Record<string, unknown>>;
  onAddEnvironment: () => void;
  onEditEnvironment: (environment: Environment) => void;
  onDeleteEnvironment: (environment: Environment) => void;
  onReorderEnvironments: (ids: string[]) => Promise<void>;
  onAddVariable: () => void;
  onEditVariable: (variable: Variable) => void;
  onDeleteVariable: (variable: Variable) => void;
  onConfirmation: (id: string, method: string, checked: boolean) => void;
  docsSettings: Record<string, unknown>;
  aiKey: string;
  onAiKey: (key: string) => void;
  aiStatus: string;
  onSaveAi: (event: FormEvent<HTMLFormElement>) => void;
  onTestAi: () => void;
  tokenTypes: TokenType[];
  onAddToken: () => void;
  onEditToken: (token: TokenType) => void;
  onDeleteToken: (token: TokenType) => void;
  scanRulesText: string;
  onScanRulesText: (text: string) => void;
  onSaveScanRules: () => void;
  onResetScanRules: (presetId?: string) => void;
  docJob: Record<string, unknown>;
  documentationMode: 'automatic' | 'manual';
  onDocumentationMode: (mode: 'automatic' | 'manual') => void;
  keptClones: string[];
  onDeleteClone: (clone: string) => void;
  onScanClone: (clone: string) => void;
  onStopDocs: () => void;
  onGenerateDocs: () => void;
  hasSnapshot: boolean;
  onCopyExternalPrompt: (kind: 'source' | 'enrich') => void;
  onExportExternalCatalog: () => void;
  onImportExternalSnapshot: () => void;
  busy: boolean;
}) {
  const [provider, setProvider] = useState(String(docsSettings.provider || 'local'));
  const [providerBaseUrl, setProviderBaseUrl] = useState(String(docsSettings.baseUrl || ''));
  const [providerModel, setProviderModel] = useState(String(docsSettings.model || ''));
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelsError, setModelsError] = useState('');
  const [scanPreset, setScanPreset] = useState('spring');
  const [searchInstructions, setSearchInstructions] = useState(preferences.apiSearch.instructions);
  const [historyClearArmed, setHistoryClearArmed] = useState(false);
  const [historyStatus, setHistoryStatus] = useState('');
  const [responseMappings, setResponseMappings] = useState<ResponseMapping[]>([]);
  const [mappingError, setMappingError] = useState('');
  const [draggedEnvironment, setDraggedEnvironment] = useState('');
  const [environmentDropTarget, setEnvironmentDropTarget] = useState('');
  const [environmentOrderError, setEnvironmentOrderError] = useState('');
  const searchInstructionsRef = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    setSearchInstructions(preferences.apiSearch.instructions);
  }, [preferences.apiSearch.instructions]);
  useEffect(() => {
    if (section !== 'variables') return;
    let active = true;
    window.desktop.listResponseMappings().then((result) => {
      if (active) setResponseMappings(arrayOf<ResponseMapping>(record(result).mappings));
    }).catch((error: unknown) => {
      if (active) setMappingError(errorMessage(error));
    });
    return () => { active = false; };
  }, [section]);
  useEffect(() => {
    setProvider(String(docsSettings.provider || 'local'));
    setProviderBaseUrl(String(docsSettings.baseUrl || ''));
    setProviderModel(String(docsSettings.model || ''));
    setAvailableModels([]);
    setModelsError('');
  }, [docsSettings.baseUrl, docsSettings.model, docsSettings.provider]);
  const changeProvider = (next: string) => {
    const currentProvider = String(docsSettings.provider || 'local');
    setProvider(next);
    setProviderBaseUrl(currentProvider === next
      ? String(docsSettings.baseUrl || '')
      : next === 'local' ? 'http://127.0.0.1:11434' : 'http://127.0.0.1:11434/v1');
    setProviderModel(currentProvider === next ? String(docsSettings.model || '') : '');
    setAvailableModels([]);
    setModelsError('');
  };
  const loadAvailableModels = async () => {
    setLoadingModels(true);
    setModelsError('');
    try {
      const result = record(await window.desktop.listModels({
        provider,
        baseUrl: providerBaseUrl,
        model: providerModel,
      }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      const models = arrayOf<string>(result.models);
      setAvailableModels(models);
      if (models.length === 0) {
        setModelsError('The server responded, but it has no installed models.');
      } else if (!providerModel || !models.includes(providerModel)) {
        setProviderModel(models[0]);
      }
    } catch (error) {
      setAvailableModels([]);
      setModelsError(errorMessage(error));
    } finally {
      setLoadingModels(false);
    }
  };
  useEffect(() => {
    if (section === 'ai' && provider === 'local' && providerBaseUrl) void loadAvailableModels();
  }, [section, provider, providerBaseUrl]);
  const insertSearchHint = (label: string, example: string) => {
    const editor = searchInstructionsRef.current;
    if (!editor) return;
    const start = editor.selectionStart;
    const end = editor.selectionEnd;
    const separator = start > 0 && !searchInstructions.slice(0, start).endsWith('\n') ? '\n' : '';
    const snippet = `${separator}${label}: ${example}`;
    const next = `${searchInstructions.slice(0, start)}${snippet}${searchInstructions.slice(end)}`;
    setSearchInstructions(next);
    window.requestAnimationFrame(() => {
      editor.focus();
      const cursor = start + snippet.length;
      editor.setSelectionRange(cursor, cursor);
    });
  };
  const nav: Array<{ id: SettingsSection; title: string; caption: string; icon: string }> = [
    { id: 'appearance', title: 'Appearance', caption: 'Theme and accent', icon: '◐' },
    { id: 'shortcuts', title: 'Keyboard shortcuts', caption: 'Customize key commands', icon: '⌘' },
    { id: 'api-search', title: 'API search', caption: 'Intent and entity hints', icon: '⌕' },
    { id: 'contracts', title: 'API contracts', caption: 'Incomplete contract approval', icon: '✓' },
    { id: 'environments', title: 'Environments', caption: 'Hosts and confirmations', icon: '◎' },
    { id: 'tokens', title: 'Token types', caption: 'Authentication setups', icon: '◈' },
    { id: 'variables', title: 'Variables', caption: 'Reusable values', icon: '⌗' },
    { id: 'ai', title: 'AI model and provider', caption: 'Optional assistance', icon: '✳' },
    { id: 'scan-rules', title: 'Scan rules', caption: 'Source annotations', icon: '⌘' },
    { id: 'documentation', title: 'Documentation', caption: 'Generated descriptions', icon: '▤' },
    { id: 'privacy', title: 'Privacy and data', caption: 'Local data and safeguards', icon: '◇' },
  ];
  const orderedNav = preferences.settingsOrder
    .map((id) => nav.find((item) => item.id === id))
    .filter((item): item is typeof nav[number] => Boolean(item));
  const reorderSettings = (source: SettingsSection, target: SettingsSection) => {
    if (source === target) return;
    const next = [...preferences.settingsOrder];
    const from = next.indexOf(source);
    const to = next.indexOf(target);
    if (from < 0 || to < 0) return;
    next.splice(from, 1);
    next.splice(to, 0, source);
    onPreferences({ settingsOrder: next });
  };
  const moveSettings = (id: SettingsSection, offset: -1 | 1) => {
    const index = preferences.settingsOrder.indexOf(id);
    const target = preferences.settingsOrder[index + offset];
    if (index >= 0 && target) reorderSettings(id, target);
  };
  const startSettingsDrag = (event: ReactDragEvent<HTMLButtonElement>, id: SettingsSection) => {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', id);
  };
  const dropSettingsItem = (event: ReactDragEvent<HTMLButtonElement>, target: SettingsSection) => {
    event.preventDefault();
    const source = event.dataTransfer.getData('text/plain') as SettingsSection;
    if (preferences.settingsOrder.includes(source)) reorderSettings(source, target);
  };
  const persistEnvironmentOrder = async (sourceId: string, targetId: string) => {
    if (!sourceId || sourceId === targetId) return;
    const ids = environments.map((environment) => environment.environmentId || environment.id || '').filter(Boolean);
    const from = ids.indexOf(sourceId);
    const to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ids.splice(from, 1);
    ids.splice(to, 0, sourceId);
    setEnvironmentOrderError('');
    try {
      await onReorderEnvironments(ids);
    } catch (error) {
      setEnvironmentOrderError(errorMessage(error));
    }
  };
  const moveEnvironment = (id: string, offset: -1 | 1) => {
    const index = environments.findIndex((environment) => (environment.environmentId || environment.id) === id);
    const target = environments[index + offset];
    if (target) void persistEnvironmentOrder(id, target.environmentId || target.id || '');
  };
  const methodsRows = (environment: Environment) => {
    const environmentId = environment.environmentId || environment.id || '';
    const row = confirmations.find((item) => item.environmentId === environmentId);
    const settings = record(row?.methods);
    return ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((method) => (
      <label className="method-confirm" key={method}><input type="checkbox" checked={settings[method] === true} onChange={(event) => onConfirmation(environmentId, method, event.target.checked)} /><span>{method}</span></label>
    ));
  };
  return (
    <div className="settings-page">
      <div className="page-heading settings-heading"><div><p className="breadcrumb">WORKSPACE <span>/</span> SETTINGS</p><h1>Settings</h1><p className="page-description">Make Reqzen work the way you do.</p></div></div>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          <p className="settings-nav-hint">Drag sections to reorder. Use Alt + ↑ or Alt + ↓ with the keyboard.</p>
          {orderedNav.map((item) => <button
            key={item.id}
            className={section === item.id ? 'active' : ''}
            type="button"
            draggable
            aria-current={section === item.id ? 'page' : undefined}
            onClick={() => onSection(item.id)}
            onDragStart={(event) => startSettingsDrag(event, item.id)}
            onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; }}
            onDrop={(event) => dropSettingsItem(event, item.id)}
            onKeyDown={(event) => {
              if (!event.altKey) return;
              if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
                event.preventDefault();
                moveSettings(item.id, event.key === 'ArrowUp' ? -1 : 1);
              }
            }}
          ><span className="settings-drag-handle" aria-hidden="true">⠿</span><span className="settings-nav-icon">{item.icon}</span><span><strong>{item.title}</strong><small>{item.caption}</small></span><span className="settings-chevron">›</span></button>)}
        </nav>
        <div className="settings-content">
          {section === 'appearance' && (
            <section className="settings-card">
              <div className="card-title-row"><div><h2>Appearance</h2><p>Comfortable to read in every light.</p></div></div>
              <Field label="Theme"><div className="segmented-control" role="group" aria-label="Theme">
                {(['system', 'light', 'dark'] as const).map((mode) => <button type="button" key={mode} className={preferences.mode === mode ? 'selected' : ''} aria-pressed={preferences.mode === mode} onClick={() => onPreferences({ mode })}>{mode === 'system' ? 'System' : mode === 'light' ? 'Light' : 'Dark'}</button>)}
              </div></Field>
              <Field label="Accent colour" hint="Colour is used for focus, primary actions, and selection.">
                <div className="palette-choices">
                  {(['blue', 'teal', 'violet', 'amber', 'graphite'] as const).map((palette) => <button key={palette} type="button" className={`palette-choice palette-${palette} ${preferences.palette === palette ? 'selected' : ''}`} aria-pressed={preferences.palette === palette} onClick={() => onPreferences({ palette })}><span />{palette === 'blue' ? 'Ocean blue' : palette[0].toUpperCase() + palette.slice(1)}</button>)}
                </div>
              </Field>
              <div className="text-size-setting">
                <div><strong>Text and interface size</strong><p>Uses your system font. Scaling also enlarges controls for readability.</p></div>
                <div className="text-size-controls" role="group" aria-label="Text and interface size">
                  <Button type="button" aria-label="Decrease text size" disabled={preferences.textScale <= 80} onClick={() => onPreferences({ textScale: preferences.textScale - 10 })}>A−</Button>
                  <output aria-live="polite">{preferences.textScale}%</output>
                  <Button type="button" aria-label="Increase text size" disabled={preferences.textScale >= 150} onClick={() => onPreferences({ textScale: preferences.textScale + 10 })}>A＋</Button>
                  <Button type="button" onClick={() => onPreferences({ textScale: 100 })} disabled={preferences.textScale === 100}>Reset</Button>
                </div>
              </div>
            </section>
          )}
          {section === 'shortcuts' && (
            <section className="settings-card">
              <div className="card-title-row"><div><h2>Keyboard shortcuts</h2><p>Select a command and press a new key combination.</p></div><Button onClick={() => onPreferences({ shortcuts: { ...defaultPreferences.shortcuts } })}>Reset defaults</Button></div>
              <div className="shortcut-editor">
                {([
                  ['command', 'Open command palette'],
                  ['settings', 'Open settings'],
                  ['find', 'Find in page'],
                  ['snapshot', 'Open snapshot'],
                  ['newRequest', 'New request'],
                  ['send', 'Send current request'],
                ] as const).map(([action, label]) => (
                  <label className="shortcut-editor-row" key={action}>
                    <span>{label}</span>
                    <input
                      readOnly
                      value={shortcut(window.desktop.platform, preferences.shortcuts[action])}
                      aria-label={`${label} shortcut`}
                      onKeyDown={(event) => {
                        event.preventDefault();
                        const value = shortcutFromKeyboardEvent(event.nativeEvent);
                        if (!value) return;
                        const duplicate = (Object.entries(preferences.shortcuts) as Array<[ShortcutAction, string]>)
                          .some(([other, shortcutValue]) => other !== action && shortcutValue === value);
                        if (duplicate) {
                          event.currentTarget.setCustomValidity('That shortcut is already assigned.');
                          event.currentTarget.reportValidity();
                          return;
                        }
                        event.currentTarget.setCustomValidity('');
                        onPreferences({ shortcuts: { ...preferences.shortcuts, [action]: value } });
                      }}
                    />
                  </label>
                ))}
              </div>
              <div className="privacy-note">Use a letter, number, comma, or Enter with optional Ctrl, Command, Alt, or Shift. Escape remains reserved for closing panels.</div>
            </section>
          )}
          {section === 'api-search' && (
            <section className="settings-card">
              <div className="card-title-row">
                <div><h2>API search hints</h2><p>Describe how natural-language searches should understand your API catalog.</p></div>
                <Button type="button" onClick={() => {
                  setSearchInstructions(defaultPreferences.apiSearch.instructions);
                  onPreferences({ apiSearch: { ...defaultPreferences.apiSearch } });
                }}>Reset defaults</Button>
              </div>
              <div className="search-hint-guide">
                <div><strong>Write natural guidance</strong><span>Use short, specific statements. The editor is free-form and preserves normal cursor, selection, and keyboard editing behavior.</span></div>
                <div className="search-hint-keywords" role="group" aria-label="Insert a search hint keyword">
                  <span>Insert:</span>
                  <button type="button" onClick={() => insertSearchHint('Action', 'Treat “find”, “fetch”, and “get” as the same request.')}>Action</button>
                  <button type="button" onClick={() => insertSearchHint('Entity', '“customer” refers to the account resource.')}>Entity</button>
                  <button type="button" onClick={() => insertSearchHint('Version', 'Prefer v2 unless another version is requested.')}>Version</button>
                  <button type="button" onClick={() => insertSearchHint('Context', 'For billing searches, use the Payments service.')}>Context</button>
                  <button type="button" onClick={() => insertSearchHint('Aliases', 'vehicle, automobile, car')}>Aliases</button>
                </div>
              </div>
              <Field label="Search guidance" hint="Action, entity, version, context, and aliases are suggested labels—not a required format.">
                <textarea
                  ref={searchInstructionsRef}
                  className="search-hints-editor"
                  rows={10}
                  maxLength={6000}
                  value={searchInstructions}
                  aria-label="API search guidance"
                  aria-describedby="api-search-scope api-search-count"
                  onChange={(event) => setSearchInstructions(event.target.value)}
                />
              </Field>
              <div className="search-hint-actions">
                <span id="api-search-count" className="search-hint-count">{searchInstructions.length.toLocaleString()} / 6,000 characters</span>
                <div className="button-row">
                  <Button type="button" disabled={searchInstructions === preferences.apiSearch.instructions} onClick={() => setSearchInstructions(preferences.apiSearch.instructions)}>Discard changes</Button>
                  <Button type="button" variant="primary" disabled={searchInstructions === preferences.apiSearch.instructions} onClick={() => onPreferences({ apiSearch: { instructions: searchInstructions } })}>Save guidance</Button>
                </div>
              </div>
              <div id="api-search-scope" className="privacy-note">Search stays within the selected service, or All services. Method, version, and entity matching always use the catalog. For reliable local alias matching, keep an “Equivalent entity names:” section with comma- or equals-separated groups; other free-form guidance improves AI-assisted ranking when enabled.</div>
            </section>
          )}
          {section === 'contracts' && (
            <>
              <section className="settings-card">
                <div className="card-title-row"><div><h2>Request Builder parameters</h2><p>Path and query parameters are always available. Header and body parameters stay disabled by default.</p></div></div>
                <label className="check-row">
                  <input
                    type="checkbox"
                    checked={preferences.showHeaderParameters}
                    onChange={(event) => onPreferences({ showHeaderParameters: event.target.checked })}
                  />
                  <span><strong>Show header parameters</strong><small>Enable declared header inputs in the Request Builder. Request-body parameters remain hidden; edit the body directly instead.</small></span>
                </label>
              </section>
              <section className="settings-card">
                <div className="card-title-row"><div><h2>Incomplete API contracts</h2><p>Approve all services at once, or choose only the services you trust.</p></div></div>
                <label className="check-row contract-all-row">
                  <input
                    type="checkbox"
                    checked={preferences.acceptAllIncompleteContracts}
                    onChange={(event) => onPreferences({
                      acceptAllIncompleteContracts: event.target.checked,
                      acceptedIncompleteServices: event.target.checked ? [] : preferences.acceptedIncompleteServices,
                    })}
                  />
                  <span><strong>Approve incomplete contracts for all APIs</strong><small>This approval still verifies enabled environments, required parameters, and request destinations.</small></span>
                </label>
                <div className="contract-service-list">
                  {services.map((service) => {
                    const incompleteCount = incompleteOperations.filter((operation) =>
                      operation.serviceId === service.serviceId || operation.serviceName === service.name).length;
                    const key = service.serviceId || service.name;
                    return (
                      <label className="contract-service-row" key={key}>
                        <input
                          type="checkbox"
                          disabled={preferences.acceptAllIncompleteContracts}
                          checked={preferences.acceptAllIncompleteContracts || preferences.acceptedIncompleteServices.includes(key)}
                          onChange={(event) => onPreferences({
                            acceptedIncompleteServices: event.target.checked
                              ? [...new Set([...preferences.acceptedIncompleteServices, key])]
                              : preferences.acceptedIncompleteServices.filter((value) => value !== key),
                          })}
                        />
                        <span><strong>{service.name}</strong><small>{incompleteCount ? `${incompleteCount} API${incompleteCount === 1 ? '' : 's'} with an incomplete contract` : 'Contract complete'}</small></span>
                      </label>
                    );
                  })}
                  {services.length === 0 && <EmptyState title="No services loaded" text="Open or scan an API catalog to manage service approvals." />}
                </div>
              </section>
            </>
          )}
          {section === 'environments' && (
            <>
              <section className="settings-card">
                <div className="card-title-row"><div><h2>Environments</h2><p>Drag to reorder. Requests are limited to the selected enabled environment's exact origin.</p></div><Button variant="primary" onClick={onAddEnvironment}>＋ Add environment</Button></div>
                {environmentOrderError && <p className="field-error" role="alert">{environmentOrderError}</p>}
                {environments.length ? environments.map((environment, index) => {
                  const id = environment.id || environment.environmentId || '';
                  return (
                  <div
                    className={`environment-card ${environmentDropTarget === id ? 'drop-target' : ''}`}
                    key={id}
                    onDragOver={(event) => { event.preventDefault(); setEnvironmentDropTarget(id); }}
                    onDrop={(event) => {
                      event.preventDefault();
                      void persistEnvironmentOrder(draggedEnvironment || event.dataTransfer.getData('text/plain'), id);
                      setDraggedEnvironment('');
                      setEnvironmentDropTarget('');
                    }}
                  >
                    <div className="environment-card-head"><span className={`environment-avatar ${environment.production ? 'is-prod' : ''}`}>{environment.name.slice(0, 1).toUpperCase()}</span><div className="environment-card-name"><strong>{environment.name}{environment.production && <span className="prod-badge">PROD</span>}</strong><code>{environment.baseUrl}</code><small>{environment.yours ? 'Your environment' : environment.overridden ? 'Snapshot environment · address overridden' : 'From snapshot'}</small></div><div className="environment-card-actions">{environment.yours && <><button type="button" className="text-button" onClick={() => onEditEnvironment(environment)}>Edit</button><button type="button" className="text-button text-danger" onClick={() => onDeleteEnvironment(environment)}>Remove</button></>}</div></div>
                    <div className="environment-order-controls">
                      <button
                        type="button"
                        className="environment-drag-handle"
                        draggable
                        aria-label={`Drag ${environment.name} to reorder`}
                        onDragStart={(event) => {
                          setDraggedEnvironment(id);
                          event.dataTransfer.effectAllowed = 'move';
                          event.dataTransfer.setData('text/plain', id);
                        }}
                        onDragEnd={() => { setDraggedEnvironment(''); setEnvironmentDropTarget(''); }}
                        title="Drag to reorder"
                      >⋮⋮</button>
                      <button type="button" className="icon-button" aria-label={`Move ${environment.name} up`} disabled={index === 0} onClick={() => moveEnvironment(id, -1)}>↑</button>
                      <button type="button" className="icon-button" aria-label={`Move ${environment.name} down`} disabled={index === environments.length - 1} onClick={() => moveEnvironment(id, 1)}>↓</button>
                    </div>
                    <div className="confirmation-settings"><strong>Ask before sending</strong><div>{methodsRows(environment)}</div><small className={environment.production ? 'confirmation-note is-production' : 'confirmation-note'}>{environment.production ? 'Production safety: keep confirmations on for write requests unless your team accepts the risk.' : 'Confirmations apply before the selected HTTP methods are sent.'}</small></div>
                  </div>
                ); }) : <EmptyState title="No environments yet" text="Add a base address to prepare requests. Requests will never be sent automatically." action={<Button onClick={onAddEnvironment}>Add environment</Button>} />}
              </section>
            </>
          )}
          {section === 'variables' && (
            <section className="settings-card">
              <div className="card-title-row"><div><h2>Variables</h2><p>Use reusable values in request inputs.</p></div><Button variant="primary" onClick={onAddVariable}>＋ Add variable</Button></div>
              {variables.length ? <div className="variable-list">{variables.map((variable) => <div className="variable-row" key={variable.id}><code>{`{{${variable.name}}}`}</code><span>{variable.value ? 'Shared value saved' : 'Environment-specific values saved'}</span><button className="text-button" type="button" onClick={() => onEditVariable(variable)}>Edit</button><button className="text-button text-danger" type="button" onClick={() => onDeleteVariable(variable)}>Remove</button></div>)}</div> : <EmptyState title="No variables yet" text="Add a variable for values you reuse across API requests." action={<Button onClick={onAddVariable}>Add variable</Button>} />}
              {responseMappings.length > 0 && (
                <div className="history-settings-panel">
                  <div><h3>Automatic response updates</h3><p>Values update only after the source API succeeds in the selected environment.</p></div>
                  {responseMappings.map((mapping) => (
                    <div className="variable-row" key={mapping.id}>
                      <code>{variables.find((variable) => variable.id === mapping.variableId)?.name || 'Removed variable'}</code>
                      <span>{mapping.operationId} · {mapping.segments.join('.')} · {environments.find((environment) => (environment.environmentId || environment.id) === mapping.environmentId)?.name || 'Unavailable environment'}{mapping.lastError ? ` · ${mapping.lastError}` : ''}</span>
                      <button type="button" className="text-button text-danger" onClick={() => {
                        void window.desktop.deleteResponseMapping(mapping.id).then((result) => {
                          const problem = resultError(result);
                          if (problem) throw new Error(problem);
                          setResponseMappings((current) => current.filter((item) => item.id !== mapping.id));
                          setMappingError('');
                        }).catch((error: unknown) => setMappingError(errorMessage(error)));
                      }}>Remove mapping</button>
                    </div>
                  ))}
                </div>
              )}
              {mappingError && <p className="field-error" role="alert">{mappingError}</p>}
            </section>
          )}
          {section === 'tokens' && (
            <section className="settings-card">
              <div className="card-title-row"><div><h2>Token types</h2><p>Reusable access-token setup for API environments.</p></div><Button variant="primary" onClick={onAddToken}>＋ Add token type</Button></div>
              <label className="check-row">
                <input
                  type="checkbox"
                  checked={preferences.useAccessTokenByDefault}
                  onChange={(event) => onPreferences({ useAccessTokenByDefault: event.target.checked })}
                />
                <span><strong>Use access token by default</strong><small>New requests start with Access Token (Bearer). Disable this to start them with No Access Token. Authentication can still be changed for each request.</small></span>
              </label>
              {tokenTypes.length ? <div className="token-list">{tokenTypes.map((token) => (
                <div className="token-card" key={token.id}>
                  <span className="environment-avatar">{token.name.slice(0, 1).toUpperCase()}</span>
                  <div className="token-card-main"><strong>{token.name}</strong><code>{token.url || (token.operation?.pathTemplate || 'Saved API token operation')}</code><small>{token.method || 'API'} · {token.auth === 'none' ? 'No access-token auth' : token.auth === 'bearer' ? 'Bearer access token' : 'Basic access token'}</small></div>
                  <div className="environment-card-actions"><button type="button" className="text-button" onClick={() => onEditToken(token)}>Edit</button><button type="button" className="text-button text-danger" onClick={() => onDeleteToken(token)}>Remove</button></div>
                </div>
              ))}</div> : <EmptyState title="No token types" text="Add a token endpoint or saved API operation to generate credentials for a request." action={<Button onClick={onAddToken}>Add token type</Button>} />}
            </section>
          )}
          {section === 'ai' && (
            <>
              <form className="settings-card" onSubmit={onSaveAi}>
                <div className="card-title-row"><div><h2>AI model and provider</h2><p>AI is optional. Basic scanning and request building work without it.</p></div><span className="optional-chip">OPTIONAL</span></div>
                <div className="ai-workflow-settings">
                  <div className="card-title-row"><div><h3>AI workflow controls</h3><p>Choose which features may contact the configured model. Offline search and deterministic field recognition always remain available.</p></div></div>
                  <label className="check-row"><input name="aiSearch" type="checkbox" defaultChecked={record(docsSettings.aiFeatures).search !== false} /><span><strong>Catalog suggestions</strong><small>Allow the AI agents to rerank search candidates. Local search remains active when disabled.</small></span></label>
                  <label className="check-row"><input name="aiRequestPlanning" type="checkbox" defaultChecked={record(docsSettings.aiFeatures).requestPlanning !== false} /><span><strong>Request planning</strong><small>Allow an applied request document to suggest path, query, header, and body values.</small></span></label>
                  <label className="check-row"><input name="aiDocumentation" type="checkbox" defaultChecked={record(docsSettings.aiFeatures).documentation !== false} /><span><strong>Documentation generation</strong><small>Allow documentation agents to use model output. Factual contract descriptions remain a separate fallback.</small></span></label>
                  <Field label="Request planning instructions" hint="Optional workspace rules appended to each request-planning prompt. Do not include secrets.">
                    <textarea name="requestPlanningInstructions" rows={4} defaultValue={String(docsSettings.requestPlanningInstructions || '')} placeholder="Prefer existing variable placeholders. Leave uncertain values blank." />
                  </Field>
                </div>
                <Field label="Provider"><select name="provider" value={provider} onChange={(event) => changeProvider(event.target.value)}><option value="local">Local model (Ollama)</option><option value="openai">OpenAI-compatible</option><option value="claude">Claude API</option></select></Field>
                {provider === 'local' && <>
                  <Field label="Local Ollama server URL" hint="Use a loopback URL on this computer."><input name="baseUrl" value={providerBaseUrl || 'http://127.0.0.1:11434'} onChange={(event) => { setProviderBaseUrl(event.target.value); setAvailableModels([]); }} placeholder="http://127.0.0.1:11434" /></Field>
                  <Field label="Installed local model"><select name="model" value={providerModel} onChange={(event) => setProviderModel(event.target.value)}><option value="">Choose an installed model</option>{availableModels.map((model) => <option value={model} key={model}>{model}</option>)}{providerModel && !availableModels.includes(providerModel) && <option value={providerModel}>{providerModel} · saved</option>}</select></Field>
                  <div className="button-row"><Button type="button" onClick={() => { void loadAvailableModels(); }} disabled={loadingModels || !providerBaseUrl.trim()}>{loadingModels ? 'Loading models…' : 'Load installed models'}</Button></div>
                  {modelsError && <p className="field-error" role="status">{modelsError}</p>}
                </>}
                {provider === 'openai' && <>
                  <Field label="OpenAI-compatible API base URL"><input name="baseUrl" value={providerBaseUrl} onChange={(event) => { setProviderBaseUrl(event.target.value); setAvailableModels([]); }} placeholder="https://api.example.com/v1" /></Field>
                  <Field label="Model ID"><input name="model" list="available-ai-models" value={providerModel} onChange={(event) => setProviderModel(event.target.value)} placeholder="Model identifier" /></Field>
                  <datalist id="available-ai-models">{availableModels.map((model) => <option value={model} key={model} />)}</datalist>
                  <div className="button-row"><Button type="button" onClick={() => { void loadAvailableModels(); }} disabled={loadingModels || !providerBaseUrl.trim()}>{loadingModels ? 'Loading models…' : 'Load available models'}</Button></div>
                  {modelsError && <p className="field-error" role="status">{modelsError}</p>}
                </>}
                {provider === 'claude' && <input type="hidden" name="baseUrl" value="" />}
                {provider === 'claude' && <input type="hidden" name="model" value="" />}
                {provider !== 'local' && <Field label="API key" hint="Held in memory only. Re-enter it after restarting Reqzen."><input type="password" autoComplete="off" value={aiKey} onChange={(event) => onAiKey(event.target.value)} placeholder={docsSettings.hasKey ? 'Key set for this session' : 'Not saved'} /></Field>}
                <label className="check-row"><input name="generateAfterScan" type="checkbox" defaultChecked={docsSettings.generateAfterScan !== false} /><span><strong>Write descriptions after scanning</strong><small>Uses the selected model to draft API descriptions after you review the scan.</small></span></label>
                <Field label="After-scan instructions"><textarea name="afterScanInstructions" rows={4} defaultValue={String(docsSettings.afterScanInstructions || '')} placeholder="Optional instructions for generated API descriptions" /></Field>
                <Field label="Manual-run instructions"><textarea name="instructions" rows={4} defaultValue={String(docsSettings.instructions || '')} placeholder="Optional instructions for documentation drafts" /></Field>
                {aiStatus && <p className="model-status"><span className="status-dot" />{aiStatus}</p>}
                <div className="button-row"><Button type="button" onClick={onTestAi} disabled={busy}>Check saved connection</Button><Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save settings'}</Button></div>
              </form>
            </>
          )}
          {section === 'documentation' && (
            <form className="settings-card" onSubmit={onSaveAi}>
              <input type="hidden" name="provider" value={String(docsSettings.provider || 'local')} />
              <input type="hidden" name="baseUrl" value={String(docsSettings.baseUrl || '')} />
              <input type="hidden" name="model" value={String(docsSettings.model || '')} />
              <div className="card-title-row"><div><h2>Documentation</h2><p>Choose what Reqzen writes after a scan or manual run.</p></div></div>
              <div className="segmented-control" role="group" aria-label="Documentation mode">
                <button type="button" className={documentationMode === 'automatic' ? 'selected' : ''} aria-pressed={documentationMode === 'automatic'} onClick={() => onDocumentationMode('automatic')}>Automatic</button>
                <button type="button" className={documentationMode === 'manual' ? 'selected' : ''} aria-pressed={documentationMode === 'manual'} onClick={() => onDocumentationMode('manual')}>Manual</button>
              </div>
              {documentationMode === 'automatic' ? <>
                <label className="check-row"><input name="generateAfterScan" type="checkbox" defaultChecked={docsSettings.generateAfterScan !== false} /><span><strong>Write descriptions after scanning</strong><small>Draft API descriptions after a successful scan.</small></span></label>
                <Field label="After-scan instructions"><textarea name="afterScanInstructions" rows={7} defaultValue={String(docsSettings.afterScanInstructions || '')} placeholder="Optional instructions for generated API descriptions" /></Field>
              </> : <>
                <div className="documentation-status manual-status">
                  <span className={`status-dot ${docJob.state === 'running' ? 'running' : ''}`} />
                  <div><strong>{docJob.state === 'running' ? `Writing documentation · ${String(docJob.done || 0)} / ${String(docJob.total || 0)}` : 'Manual documentation run'}</strong><small>{docJob.state === 'running' ? 'Descriptions are being generated for the current catalog.' : 'Generate descriptions for APIs in the currently loaded catalog.'}</small></div>
                  {docJob.state === 'running' ? <Button type="button" onClick={onStopDocs}>Stop</Button> : <Button type="button" variant="primary" onClick={onGenerateDocs}>Generate now</Button>}
                </div>
                <DocumentationProgress job={docJob} />
                <Field label="Manual-run instructions"><textarea name="instructions" rows={7} defaultValue={String(docsSettings.instructions || '')} placeholder="Optional instructions for documentation drafts" /></Field>
              </>}
              <div className="privacy-note">Documentation generation uses the AI provider selected in AI model and provider. Review generated text before sharing.</div>
              <div className="scan-secondary-panel">
                <h3>Use an external AI tool</h3>
                <p>Copy a prompt to generate a snapshot from source, or export the current catalog and enrich it externally. Save the complete JSON response and import it as a snapshot.</p>
                <p>Prompts use your saved manual instructions and the active Scan Rules so an external tool identifies APIs consistently. Snapshot exports can include selected environments, token types, and variables. Review all source and catalog data before sharing.</p>
                <div className="external-workflows">
                  <div className="external-workflow">
                    <strong>Start from source</strong>
                    <span>Use with a tool that can inspect your project.</span>
                    <Button type="button" onClick={() => onCopyExternalPrompt('source')}>Copy source prompt</Button>
                  </div>
                  <div className="external-workflow">
                    <strong>Enrich this catalog</strong>
                    <span>Export your catalog and provide it with the prompt.</span>
                    <div className="button-row">
                      <Button type="button" onClick={() => onCopyExternalPrompt('enrich')}>Copy enrichment prompt</Button>
                      <Button type="button" disabled={!hasSnapshot} onClick={onExportExternalCatalog}>Export catalog</Button>
                    </div>
                  </div>
                </div>
                <div className="external-import"><span>Have a generated snapshot?</span><Button type="button" onClick={onImportExternalSnapshot}>Import snapshot</Button></div>
              </div>
              <div className="button-row"><Button type="button" onClick={() => onSection('ai')}>Configure AI provider</Button><Button variant="primary" type="submit" disabled={busy}>Save documentation settings</Button></div>
            </form>
          )}
          {section === 'scan-rules' && (
            <section className="settings-card">
              <div className="card-title-row"><div><h2>Scan rules</h2><p>Choose a framework preset or edit annotation and route rules.</p></div></div>
              <div className="scan-preset-grid" role="radiogroup" aria-label="Source scanning approach">
                {[
                  ['spring', 'Spring', 'Java annotations'],
                  ['nestjs', 'NestJS', 'TypeScript decorators'],
                  ['fastapi', 'FastAPI', 'Python routes'],
                  ['express', 'Express', 'JavaScript / TypeScript'],
                  ['flask', 'Flask', 'Python routes'],
                  ['django', 'Django', 'Python URL patterns'],
                ].map(([id, title, detail]) => (
                  <button type="button" key={id} role="radio" aria-checked={scanPreset === id} className={`scan-preset ${scanPreset === id ? 'selected' : ''}`} onClick={() => setScanPreset(id)}>
                    <strong>{title}</strong><span>{detail}</span>
                  </button>
                ))}
              </div>
              <div className="scan-rule-toolbar">
                <Field label="Framework preset"><select value={scanPreset} onChange={(event) => setScanPreset(event.target.value)}><option value="spring">Spring MVC · Java</option><option value="nestjs">NestJS · TypeScript</option><option value="fastapi">FastAPI · Python</option><option value="express">Express · JavaScript</option><option value="flask">Flask · Python</option><option value="django">Django · Python</option></select></Field>
                <div className="button-row">
                  <Button onClick={() => onResetScanRules(scanPreset)}>Load preset</Button>
                  <Button onClick={() => onScanRulesText(JSON.stringify({
                    name: 'My custom framework',
                    fileExtensions: ['.custom'],
                    skipFilePattern: '',
                    skipPathPattern: '(^|/)(src/test|test|tests|__tests__)/',
                    classMarkers: ['Resource'],
                    basePathAnnotation: 'Resource',
                    mappings: [{ annotation: 'Get', method: 'GET' }, { annotation: 'Post', method: 'POST' }],
                    defaultMethod: 'GET',
                    methodArgument: null,
                    pathArguments: ['path', 'value'],
                    pathParamStyle: 'braces',
                    parameters: [],
                    deprecatedMarkers: ['Deprecated'],
                    visibilityMarkers: [{ annotation: 'Hidden', visibility: 'HIDDEN' }, { annotation: 'InternalApi', visibility: 'HIDDEN' }],
                    versionPattern: '(?:^|/)(v\\d+(?:\\.\\d+)?)(?=/|$)',
                  }, null, 2))}>＋ Add custom rule</Button>
                </div>
              </div>
              <Field label="Rule set JSON" hint="Built-in Python and JavaScript route scanning remains available alongside custom rules.">
                <textarea className="code-editor" rows={18} spellCheck={false} value={scanRulesText} onChange={(event) => onScanRulesText(event.target.value)} />
              </Field>
              <div className="button-row"><Button variant="primary" onClick={onSaveScanRules} disabled={busy || !scanRulesText.trim()}>Save scan rules</Button></div>
              <div className="scan-secondary-panel">
                <div className="card-title-row"><div><h3>Documentation</h3><p>Automatic and manual API descriptions.</p></div></div>
                <div className="documentation-status">
                  <span className={`status-dot ${docJob.state === 'running' ? 'running' : ''}`} />
                  <div><strong>{docJob.state === 'running' ? `Writing documentation · ${String(docJob.done || 0)} / ${String(docJob.total || 0)}` : docJob.state === 'failed' ? 'Documentation run failed' : 'Documentation ready'}</strong><small>{String(docJob.reason || 'Use the configured AI provider to describe APIs.')}</small></div>
                  {docJob.state === 'running' ? <Button onClick={onStopDocs}>Stop</Button> : <Button variant="primary" onClick={onGenerateDocs}>Generate documentation</Button>}
                </div>
                <DocumentationProgress job={docJob} />
              </div>
              {keptClones.length > 0 && (
                <div className="scan-secondary-panel">
                  <div className="card-title-row"><div><h3>Kept cloned projects</h3><p>Local copies from completed scans.</p></div></div>
                  {keptClones.map((clone) => <div className="kept-clone-row" key={clone}><code>{clone}</code><div className="button-row"><button type="button" className="text-button" onClick={() => onScanClone(clone)}>Scan</button><button type="button" className="text-button text-danger" onClick={() => onDeleteClone(clone)}>Delete</button></div></div>)}
                </div>
              )}
            </section>
          )}
          {section === 'privacy' && (
            <section className="settings-card privacy-settings">
              <div className="card-title-row"><div><h2>Privacy and data</h2><p>Reqzen is designed to keep you in control of your code and requests.</p></div></div>
              <div className="history-settings-panel">
                <div className="card-title-row"><div><h3>Request history</h3><p>Known credentials are masked, but other private data may remain. Local history is not encrypted.</p></div></div>
                <label className="check-row history-restore-setting">
                  <input
                    type="checkbox"
                    checked={preferences.requestHistory.restoreLastExecution}
                    onChange={(event) => onPreferences({
                      requestHistory: {
                        ...preferences.requestHistory,
                        restoreLastExecution: event.target.checked,
                      },
                    })}
                  />
                  <span><strong>Remember last execution</strong><small>Restore each API’s last request inputs and displayed response when you return. Sensitive request inputs remain redacted.</small></span>
                </label>
                <div className="form-grid history-settings-grid">
                  <Field label="Storage">
                    <select value={preferences.requestHistory.mode} onChange={(event) => onPreferences({
                      requestHistory: { ...preferences.requestHistory, mode: event.target.value as 'local' | 'session' },
                    })}>
                      <option value="local">On this computer</option>
                      <option value="session">This session only</option>
                    </select>
                  </Field>
                  <Field label="Keep for">
                    <select value={preferences.requestHistory.retentionDays} onChange={(event) => onPreferences({
                      requestHistory: { ...preferences.requestHistory, retentionDays: Number(event.target.value) },
                    })}>
                      <option value={7}>7 days</option>
                      <option value={30}>30 days</option>
                      <option value={90}>90 days</option>
                      <option value={365}>1 year</option>
                    </select>
                  </Field>
                  <Field label="Maximum entries">
                    <select value={preferences.requestHistory.maxEntries} onChange={(event) => onPreferences({
                      requestHistory: { ...preferences.requestHistory, maxEntries: Number(event.target.value) },
                    })}>
                      <option value={100}>100</option>
                      <option value={500}>500</option>
                      <option value={1000}>1,000</option>
                      <option value={2000}>2,000</option>
                    </select>
                  </Field>
                </div>
                <div className="button-row">
                  {!historyClearArmed ? <Button type="button" variant="danger" onClick={() => { setHistoryStatus(''); setHistoryClearArmed(true); }}>Clear request history…</Button> : (
                    <>
                      <Button type="button" onClick={() => setHistoryClearArmed(false)}>Cancel</Button>
                      <Button type="button" variant="danger" onClick={() => {
                        void window.desktop.clearRequestHistory({}).then((result) => {
                          const problem = resultError(result);
                          setHistoryStatus(problem || 'Request history cleared.');
                          setHistoryClearArmed(false);
                        }).catch((error: unknown) => {
                          setHistoryStatus(errorMessage(error));
                          setHistoryClearArmed(false);
                        });
                      }}>Clear all saved runs</Button>
                    </>
                  )}
                </div>
                {historyClearArmed && <p className="field-error">This permanently removes all local and session request history.</p>}
                {historyStatus && <p className="field-hint">{historyStatus}</p>}
              </div>
              <div className="privacy-point"><span>01</span><div><strong>Local-first by default</strong><p>Scans run on this computer. GitHub scanning only contacts GitHub; request calls only run after you choose Send.</p></div></div>
              <div className="privacy-point"><span>02</span><div><strong>Credentials are protected</strong><p>Request tokens stay in memory for the current session. Known credentials are redacted from AI prompts and request responses.</p></div></div>
              <div className="privacy-point"><span>03</span><div><strong>Requests are checked</strong><p>HTTP and HTTPS destinations are bound to the selected enabled environment. Sensitive HTTP, production, write methods, and incomplete contracts may require extra confirmation.</p></div></div>
              <div className="privacy-note">Environment and variable values are stored locally. Protect your operating-system account and review exports before sharing.</div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

export default App;
