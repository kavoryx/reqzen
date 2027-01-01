const crypto = require('crypto');
const storage = require('./storage');
const fs = require('fs');
const path = require('path');
const { sensitiveName } = require('./aiRedaction');

const SCHEMA_VERSION = 1;
const { apiIdOf } = require('./apiId');
const MAX_ENTRIES = 2000;
const MAX_DAYS = 3650;
const DEFAULT_OPTIONS = { mode: 'local', retentionDays: 30, maxEntries: 2000, restoreLastExecution: true };

function sanitizeOptions(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  return {
    mode: value.mode === 'session' ? 'session' : 'local',
    retentionDays: Number.isInteger(value.retentionDays) && value.retentionDays >= 1 && value.retentionDays <= MAX_DAYS
      ? value.retentionDays
      : DEFAULT_OPTIONS.retentionDays,
    maxEntries: Number.isInteger(value.maxEntries) && value.maxEntries >= 10 && value.maxEntries <= MAX_ENTRIES
      ? value.maxEntries
      : DEFAULT_OPTIONS.maxEntries,
    restoreLastExecution: typeof value.restoreLastExecution === 'boolean'
      ? value.restoreLastExecution
      : DEFAULT_OPTIONS.restoreLastExecution,
  };
}

function text(value, max) {
  return typeof value === 'string' ? value.slice(0, max) : '';
}

function plainObject(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function sanitizeHeaders(value, redact) {
  return Object.fromEntries(Object.entries(plainObject(value)).flatMap(([name, raw]) => {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(name)) return [];
    const lower = name.toLowerCase();
    const safeValue = sensitiveName(lower) || ['authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-api-key']
      .includes(lower) ? '[REDACTED]' : redact(String(raw ?? '')).slice(0, 8000);
    return [[name.slice(0, 200), safeValue]];
  }).slice(0, 200));
}

function preserveResponseHeaders(value) {
  return Object.fromEntries(Object.entries(plainObject(value)).flatMap(([name, raw]) => {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(name)) return [];
    return [[name, String(raw ?? '')]];
  }));
}

function sanitizeBody(body, redact) {
  if (typeof body !== 'string') return null;
  try {
    const parsed = JSON.parse(body);
    let changed = false;
    const visit = (value) => {
      if (Array.isArray(value)) return value.map(visit);
      if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value).map(([name, child]) => {
          if (sensitiveName(name)) {
            changed = true;
            return [name, '[REDACTED]'];
          }
          return [name, visit(child)];
        }));
      }
      if (typeof value !== 'string') return value;
      const safe = redact(value);
      if (safe !== value) changed = true;
      return safe;
    };
    const safe = visit(parsed);
    return changed ? JSON.stringify(safe, null, 2) : body;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  const protectedFields = body
    .replace(/((?:^|[?&;\s])(?:access[_-]?token|refresh[_-]?token|token|password|passwd|secret|api[_-]?key|client[_-]?secret)\s*=\s*)("[^"]*"|'[^']*'|[^&;\r\n]*)/gi,
      (_match, prefix, value) => `${prefix}${value.startsWith('"') ? '"[REDACTED]"' : value.startsWith("'") ? "'[REDACTED]'" : '[REDACTED]'}`)
    .replace(/(\s)([A-Za-z_][\w:.-]*)(\s*=\s*)(["'])(.*?)\4/g, (match, space, name, equals, quote) =>
      sensitiveName(name) ? `${space}${name}${equals}${quote}[REDACTED]${quote}` : match)
    .replace(/(<([A-Za-z_][\w:.-]*)\b[^>]*>)([^<]*)(<\/\2\s*>)/g, (match, open, name, _value, close) =>
      sensitiveName(name) ? `${open}[REDACTED]${close}` : match);
  return redact(protectedFields);
}

function sanitizeUrl(value, redact) {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value);
    let changed = false;
    if (url.username || url.password) {
      if (url.username) url.username = '[REDACTED]';
      if (url.password) url.password = '[REDACTED]';
      changed = true;
    }
    for (const [name, item] of url.searchParams) {
      const safe = sensitiveName(name) ? '[REDACTED]' : redact(item);
      if (safe !== item) {
        url.searchParams.set(name, safe);
        changed = true;
      }
    }
    return redact(changed ? url.toString() : value);
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    return redact(value);
  }
}

function sanitizeDraftBody(value, redact) {
  const body = plainObject(value);
  if (!body.mode) return null;
  const file = plainObject(body.file);
  const sanitizeTextField = (item) => {
    const field = plainObject(item);
    const name = text(field.key || field.name, 500);
    return {
      key: name,
      value: sensitiveName(name) ? '[REDACTED]' : redact(text(field.value, 100000)),
      enabled: field.enabled !== false,
    };
  };
  return {
    mode: text(body.mode, 30),
    mediaType: text(body.mediaType, 300),
    format: text(body.format, 30),
    value: sanitizeBody(typeof body.value === 'string' ? body.value.slice(0, 1000000) : '', redact),
    fields: Array.isArray(body.fields) ? body.fields.slice(0, 200).map(sanitizeTextField) : [],
    multipartFields: Array.isArray(body.multipartFields)
      ? body.multipartFields.slice(0, 200).map((item) => {
        const field = plainObject(item);
        const selected = sanitizeTextField(field);
        const attached = plainObject(field.file);
        return {
          ...selected,
          kind: field.kind === 'file' ? 'file' : 'text',
          file: attached.name ? {
            id: '',
            name: text(attached.name, 500),
            size: Number.isFinite(attached.size) && attached.size >= 0 ? Math.round(attached.size) : 0,
            contentType: text(attached.contentType, 200),
          } : null,
        };
      })
      : [],
    file: file.name ? {
      id: '',
      name: text(file.name, 500),
      size: Number.isFinite(file.size) && file.size >= 0 ? Math.round(file.size) : 0,
      contentType: text(file.contentType, 200),
    } : null,
    query: redact(text(body.query, 1000000)),
    variables: sanitizeBody(typeof body.variables === 'string' ? body.variables.slice(0, 1000000) : '{}', redact),
  };
}

function sanitizeDraft(value, redact) {
  const draft = plainObject(value);
  if (!draft.environmentId && !Object.keys(draft.values || {}).length && !draft.body) return null;
  const values = Object.fromEntries(Object.entries(plainObject(draft.values)).map(([name, item]) => [
    name.slice(0, 200),
    sensitiveName(name) ? '[REDACTED]' : redact(text(item, 100000)),
  ]).slice(0, 500));
  const headers = text(draft.headers, 100000).split(/\r?\n/).map((line) => {
    const separator = line.indexOf(':');
    if (separator <= 0) return redact(line);
    const name = line.slice(0, separator).trim();
    const item = line.slice(separator + 1).trim();
    return `${name}: ${sensitiveName(name) ? '[REDACTED]' : redact(item)}`;
  }).join('\n');
  return {
    environmentId: text(draft.environmentId, 200),
    useAccessToken: draft.useAccessToken === true,
    acceptIncomplete: draft.acceptIncomplete === true,
    values,
    document: redact(text(draft.document, 200000)),
    headers,
    body: sanitizeDraftBody(draft.body, redact),
  };
}

function sanitizeEntry(input, redact = String, now = Date.now()) {
  const raw = plainObject(input);
  const request = plainObject(raw.request);
  const response = plainObject(raw.response);
  const operation = plainObject(raw.operation);
  const headers = sanitizeHeaders(request.headers, redact);
  const body = sanitizeBody(request.body, redact);
  const bodyMetadata = plainObject(request.bodyMetadata);
  const createdAt = new Date(now).toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    id: typeof raw.id === 'string' ? raw.id : `run:${crypto.randomUUID()}`,
    workspaceId: text(raw.workspaceId, 200),
    operationId: text(operation.operationId || raw.operationId, 500),
    operation: {
      operationId: text(operation.operationId || raw.operationId, 500),
      serviceId: text(operation.serviceId, 500),
      serviceName: text(operation.serviceName, 500),
      contractVersion: text(operation.contractVersion, 200),
      method: text(operation.method || request.method, 12).toUpperCase(),
      path: text(operation.path, 2000),
      summary: text(operation.summary, 500),
      ...(operation.protocol === 'graphql' ? {
        protocol: 'graphql',
        operationType: text(operation.operationType, 20),
        graphqlField: text(operation.graphqlField, 200),
      } : {}),
    },
    // The one value that names this API everywhere (lib/apiId.js); it also groups Recent APIs.
    apiId: apiIdOf({ ...operation, method: operation.method || request.method }),
    createdAt,
    environmentName: text(raw.environmentName, 200),
    request: {
      method: text(request.method, 12).toUpperCase(),
      url: sanitizeUrl(text(request.url, 12000), redact),
      headers,
      body,
      draft: sanitizeDraft(request.draft, redact),
      bodyMetadata: {
        mode: text(bodyMetadata.mode, 30),
        size: Number.isFinite(bodyMetadata.size) && bodyMetadata.size >= 0 ? Math.round(bodyMetadata.size) : 0,
        boundary: text(bodyMetadata.boundary, 100),
        file: (() => {
          const file = plainObject(bodyMetadata.file);
          return file.name ? {
            name: text(file.name, 500),
            size: Number.isFinite(file.size) && file.size >= 0 ? Math.round(file.size) : 0,
            contentType: text(file.contentType, 200),
          } : {};
        })(),
        files: Array.isArray(bodyMetadata.files)
          ? bodyMetadata.files.slice(0, 100).map((item) => ({
            name: text(item && item.name, 200),
            fileName: text(item && item.fileName, 500),
            size: Number.isFinite(item && item.size) && item.size >= 0 ? Math.round(item.size) : 0,
          }))
          : [],
      },
    },
    response: {
      status: Number.isInteger(response.status) ? response.status : null,
      headers: preserveResponseHeaders(response.headers),
      body: typeof response.body === 'string' ? response.body : null,
      durationMs: Number.isFinite(response.durationMs) && response.durationMs >= 0 ? Math.round(response.durationMs) : null,
      sizeBytes: Number.isFinite(response.sizeBytes) && response.sizeBytes >= 0 ? Math.round(response.sizeBytes) : 0,
      problems: Array.isArray(response.problems)
        ? response.problems.filter((item) => typeof item === 'string').slice(0, 20)
        : [],
    },
    outcome: ['success', 'http-error', 'network-error', 'validation-error'].includes(raw.outcome)
      ? raw.outcome
      : 'validation-error',
    pinned: raw.pinned === true,
    // Added in S10. Older entries do not have it, so it is only present when valid.
    ...(['success', 'partial', 'failed', 'policy-blocked', 'network-error'].includes(raw.resultClass) ? { resultClass: raw.resultClass } : {}),
  };
}

function isEntry(value) {
  return value && typeof value === 'object'
    && value.schemaVersion === SCHEMA_VERSION
    && typeof value.id === 'string'
    && typeof value.createdAt === 'string';
}

function read(file) {
  try {
    const data = storage.readJson(file, { validate: (value) => Array.isArray(value) && value.every(isEntry) });
    if (!Array.isArray(data) || !data.every(isEntry)) throw new Error('Request history has an invalid format.');
    return data;
  } catch (error) {
    if (error && error.code === 'ENOENT') return [];
    throw error;
  }
}

function write(file, entries) {
  storage.writeJson(file, entries);
}

function retain(entries, options, now = Date.now()) {
  const clean = sanitizeOptions(options);
  const oldest = now - clean.retentionDays * 24 * 60 * 60 * 1000;
  const recent = entries.filter((entry) => entry.pinned || Date.parse(entry.createdAt) >= oldest);
  const pinned = recent.filter((entry) => entry.pinned);
  const unpinned = recent.filter((entry) => !entry.pinned).slice(-clean.maxEntries);
  return [...pinned, ...unpinned].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

function createStore(file, initialOptions = DEFAULT_OPTIONS, redact = String) {
  let memory = [];
  let options = sanitizeOptions(initialOptions);
  const stored = read(file);
  let disk = stored.map((entry) => ({
    ...sanitizeEntry(entry, redact, Date.parse(entry.createdAt)),
    createdAt: entry.createdAt,
  }));
  disk = retain(disk, options);
  if (options.mode === 'session') {
    memory = retain(disk, options);
    disk = [];
    try { fs.unlinkSync(file); } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  } else if (JSON.stringify(stored) !== JSON.stringify(disk)) write(file, disk);

  const entries = () => options.mode === 'session' ? memory : disk;
  const commit = (next) => {
    const retained = retain(next, options);
    if (options.mode === 'session') memory = retained;
    else {
      write(file, retained);
      disk = retained;
    }
  };
  const setOptions = (next) => {
    const previous = options;
    const updated = sanitizeOptions(next);
    if (previous.mode === updated.mode && previous.retentionDays === updated.retentionDays
      && previous.maxEntries === updated.maxEntries
      && previous.restoreLastExecution === updated.restoreLastExecution) return;
    if (previous.mode === 'local' && updated.mode === 'session') {
      try {
        fs.unlinkSync(file);
      } catch (error) {
        if (error && error.code !== 'ENOENT') throw error;
      }
      memory = retain(disk, updated);
      disk = [];
    } else if (previous.mode === 'session' && updated.mode === 'local') {
      const retained = retain(memory, updated);
      write(file, retained);
      disk = retained;
      memory = [];
    } else if (updated.mode === 'local') {
      const retained = retain(disk, updated);
      write(file, retained);
      disk = retained;
    } else {
      memory = retain(memory, updated);
    }
    options = updated;
  };
  return {
    options: () => ({ ...options }),
    setOptions,
    add(input, redact) {
      const entry = sanitizeEntry(input, redact);
      commit([...entries(), entry]);
      return entry;
    },
    listPage(filter = {}) {
      const workspaceId = typeof filter.workspaceId === 'string' ? filter.workspaceId : null;
      const operationId = typeof filter.operationId === 'string' ? filter.operationId : '';
      const limit = Number.isInteger(filter.limit) ? Math.max(1, Math.min(500, filter.limit)) : 200;
      const offset = Number.isInteger(filter.offset) ? Math.max(0, filter.offset) : 0;
      const query = typeof filter.query === 'string' ? filter.query.trim().toLowerCase() : '';
      const matches = entries()
        .filter((entry) => (workspaceId === null || entry.workspaceId === workspaceId)
          && (!operationId || entry.operationId === operationId)
          && (filter.pinned !== true || entry.pinned)
          && (!query || [
            entry.operation.method, entry.operation.path, entry.operation.summary, entry.environmentName,
            entry.request.url, entry.response.status, entry.outcome,
          ].some((value) => String(value ?? '').toLowerCase().includes(query))))
        .slice().reverse();
      const page = matches.slice(offset, offset + limit)
        .map(({ request, response, ...summary }) => ({
          ...summary,
          requestMethod: request.method,
          requestUrl: request.url,
          response: {
            status: response.status,
            durationMs: response.durationMs,
            sizeBytes: response.sizeBytes,
            problems: response.problems,
          },
        }));
      return { entries: page, total: matches.length };
    },
    list(filter = {}) {
      return this.listPage(filter).entries;
    },
    listRecent(filter = {}) {
      const limit = Number.isInteger(filter.limit) ? Math.max(1, Math.min(2000, filter.limit)) : 20;
      const seen = new Set();
      const recent = [];
      for (const entry of entries().slice().reverse()) {
        const key = require('./operationIdentity').recentKeyOf(entry.workspaceId, entry.operation);
        if (seen.has(key)) continue;
        seen.add(key);
        const hidden = filter.hiddenKeys instanceof Set && filter.hiddenKeys.has(key);
        if (!hidden) recent.push({
          key,
          apiId: entry.apiId || apiIdOf(entry.operation),
          historyId: entry.id,
          workspaceId: entry.workspaceId,
          operationId: entry.operationId,
          operation: entry.operation,
          createdAt: entry.createdAt,
          environmentName: entry.environmentName,
          status: entry.response.status,
          outcome: entry.outcome,
        });
        if (recent.length >= limit) break;
      }
      return recent;
    },
    get(id) {
      const entry = entries().find((item) => item.id === id);
      return entry ? structuredClone(entry) : null;
    },
    setPinned(id, pinned) {
      const entry = entries().find((item) => item.id === id);
      if (!entry) return null;
      const updated = { ...entry, pinned: pinned === true };
      commit(entries().map((item) => item.id === id ? updated : item));
      return structuredClone(updated);
    },
    remove(id) {
      commit(entries().filter((entry) => entry.id !== id));
    },
    clear(workspaceId = null, operationId = '') {
      const keep = entries().filter((entry) => {
        const matchesWorkspace = workspaceId === null || entry.workspaceId === workspaceId;
        const matchesOperation = !operationId || entry.operationId === operationId;
        return !matchesWorkspace || !matchesOperation;
      });
      commit(keep);
    },
  };
}

module.exports = {
  createStore,
  sanitizeEntry,
  sanitizeBody,
  sanitizeOptions,
  read,
  write,
  retain,
  DEFAULT_OPTIONS,
};
