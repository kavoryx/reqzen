const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SCHEMA_VERSION = 1;
const MAX_BODY_LENGTH = 1024 * 1024;
const MAX_ENTRIES = 2000;
const MAX_DAYS = 3650;
const DEFAULT_OPTIONS = { mode: 'local', retentionDays: 30, maxEntries: 2000 };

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
    const safeValue = ['authorization', 'proxy-authorization', 'cookie', 'set-cookie', 'x-api-key']
      .includes(lower) ? '[REDACTED]' : redact(String(raw ?? '')).slice(0, 8000);
    return [[name.slice(0, 200), safeValue]];
  }).slice(0, 200));
}

function sanitizeEntry(input, redact = String, now = Date.now()) {
  const raw = plainObject(input);
  const request = plainObject(raw.request);
  const response = plainObject(raw.response);
  const operation = plainObject(raw.operation);
  const headers = sanitizeHeaders(request.headers, redact);
  const body = text(request.body, MAX_BODY_LENGTH);
  const responseBody = text(response.body, MAX_BODY_LENGTH);
  const createdAt = new Date(now).toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    id: typeof raw.id === 'string' ? raw.id : `run:${crypto.randomUUID()}`,
    workspaceId: text(raw.workspaceId, 200),
    operationId: text(operation.operationId || raw.operationId, 500),
    operation: {
      operationId: text(operation.operationId || raw.operationId, 500),
      method: text(operation.method || request.method, 12).toUpperCase(),
      path: text(operation.path, 2000),
      summary: text(operation.summary, 500),
    },
    createdAt,
    environmentName: text(raw.environmentName, 200),
    request: {
      method: text(request.method, 12).toUpperCase(),
      url: redact(text(request.url, 12000)),
      headers,
      body: body ? redact(body) : null,
    },
    response: {
      status: Number.isInteger(response.status) ? response.status : null,
      headers: sanitizeHeaders(response.headers, redact),
      body: responseBody ? redact(responseBody) : null,
      durationMs: Number.isFinite(response.durationMs) && response.durationMs >= 0 ? Math.round(response.durationMs) : null,
      sizeBytes: Number.isFinite(response.sizeBytes) && response.sizeBytes >= 0 ? Math.round(response.sizeBytes) : 0,
      problems: Array.isArray(response.problems)
        ? response.problems.filter((item) => typeof item === 'string').map((item) => redact(item).slice(0, 4000)).slice(0, 20)
        : [],
    },
    outcome: ['success', 'http-error', 'network-error', 'validation-error'].includes(raw.outcome)
      ? raw.outcome
      : 'validation-error',
    pinned: raw.pinned === true,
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
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return (Array.isArray(data) ? data : []).filter(isEntry).slice(-MAX_ENTRIES);
  } catch {
    return [];
  }
}

function write(file, entries) {
  const directory = path.dirname(file);
  const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.mkdirSync(directory, { recursive: true });
  fs.writeFileSync(temporary, JSON.stringify(entries.slice(-MAX_ENTRIES), null, 2), { mode: 0o600 });
  fs.renameSync(temporary, file);
}

function retain(entries, options, now = Date.now()) {
  const clean = sanitizeOptions(options);
  const oldest = now - clean.retentionDays * 24 * 60 * 60 * 1000;
  const recent = entries.filter((entry) => entry.pinned || Date.parse(entry.createdAt) >= oldest);
  const pinned = recent.filter((entry) => entry.pinned);
  const unpinned = recent.filter((entry) => !entry.pinned).slice(-Math.max(0, clean.maxEntries - pinned.length));
  return [...pinned, ...unpinned].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
}

function createStore(file, initialOptions = DEFAULT_OPTIONS) {
  let memory = [];
  let options = sanitizeOptions(initialOptions);
  let disk = read(file);

  const entries = () => options.mode === 'session' ? memory : disk;
  const save = () => {
    if (options.mode === 'session') return;
    disk = retain(disk, options);
    write(file, disk);
  };
  const setOptions = (next) => {
    const previous = options;
    options = sanitizeOptions(next);
    if (previous.mode === 'local' && options.mode === 'session') {
      memory = disk.slice();
      disk = [];
      try {
        fs.unlinkSync(file);
      } catch (error) {
        if (error && error.code !== 'ENOENT') throw error;
      }
    } else if (previous.mode === 'session' && options.mode === 'local') {
      disk = memory.slice();
      memory = [];
      save();
    } else {
      save();
    }
  };
  return {
    options: () => ({ ...options }),
    setOptions,
    add(input, redact) {
      const entry = sanitizeEntry(input, redact);
      if (options.mode === 'session') {
        memory = retain([...memory, entry], options);
      } else {
        disk = retain([...disk, entry], options);
        save();
      }
      return entry;
    },
    list(filter = {}) {
      const workspaceId = typeof filter.workspaceId === 'string' ? filter.workspaceId : '';
      const operationId = typeof filter.operationId === 'string' ? filter.operationId : '';
      const limit = Number.isInteger(filter.limit) ? Math.max(1, Math.min(500, filter.limit)) : 200;
      return entries()
        .filter((entry) => (!workspaceId || entry.workspaceId === workspaceId)
          && (!operationId || entry.operationId === operationId)
          && (filter.pinned !== true || entry.pinned))
        .slice(-limit)
        .reverse()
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
    },
    get(id) {
      const entry = entries().find((item) => item.id === id);
      return entry ? structuredClone(entry) : null;
    },
    setPinned(id, pinned) {
      const source = entries();
      const entry = source.find((item) => item.id === id);
      if (!entry) return null;
      entry.pinned = pinned === true;
      save();
      return structuredClone(entry);
    },
    remove(id) {
      if (options.mode === 'session') memory = memory.filter((entry) => entry.id !== id);
      else {
        disk = disk.filter((entry) => entry.id !== id);
        save();
      }
    },
    clear(workspaceId = '', operationId = '') {
      const keep = entries().filter((entry) => {
        const matchesWorkspace = !workspaceId || entry.workspaceId === workspaceId;
        const matchesOperation = !operationId || entry.operationId === operationId;
        return !matchesWorkspace || !matchesOperation;
      });
      if (options.mode === 'session') memory = keep;
      else {
        disk = keep;
        save();
      }
    },
  };
}

module.exports = {
  createStore,
  sanitizeEntry,
  sanitizeOptions,
  read,
  write,
  retain,
  DEFAULT_OPTIONS,
};
