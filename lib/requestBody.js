const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAX_TEXT_BYTES = 1024 * 1024;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MODES = new Set(['none', 'raw', 'form-urlencoded', 'multipart', 'binary', 'graphql']);
const MIME_TYPE = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+\/[!#$%&'*+.^_`|~0-9A-Za-z-]+[^\S\r\n]*(?:;[^;=\r\n]+=[^;\r\n]+)*$/;

function headerValue(headers, wanted) {
  const match = Object.entries(headers || {}).find(([name]) => name.toLowerCase() === wanted.toLowerCase());
  return match ? String(match[1]) : '';
}

function mediaBase(value) {
  return String(value || '').split(';', 1)[0].trim().toLowerCase();
}

function normalizeRequestBody(input) {
  if (input == null) return { mode: 'none' };
  if (typeof input === 'string') return { mode: 'raw', raw: input, mediaType: null };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return input;
  const isLegacy = !Object.hasOwn(input, 'mode') && typeof input.body === 'string';
  return isLegacy ? { mode: 'raw', raw: input.body, mediaType: null } : { ...input };
}

function requestBodyContentTypes(operation) {
  const requestBody = operation?.definition?.operation?.requestBody;
  if (!requestBody || typeof requestBody !== 'object' || !requestBody.content
      || typeof requestBody.content !== 'object' || Array.isArray(requestBody.content)) return [];
  return Object.keys(requestBody.content);
}

function validateMediaType(mode, mediaType) {
  if (mediaType == null || mediaType === '') return;
  if (typeof mediaType !== 'string' || !MIME_TYPE.test(mediaType.trim()) || /[\r\n]/.test(mediaType)) {
    throw new TypeError('mediaType must be a valid media type.');
  }
  const base = mediaBase(mediaType);
  const expected = {
    'form-urlencoded': 'application/x-www-form-urlencoded',
  }[mode];
  if (expected && base !== expected) throw new TypeError(`${mode} requires the ${expected} mediaType.`);
  if (mode === 'multipart' && !base.startsWith('multipart/')) {
    throw new TypeError('multipart requires a multipart/* mediaType.');
  }
}

function activeFields(model, mode) {
  if (!Array.isArray(model.fields)) throw new TypeError(`${mode} fields must be an array.`);
  return model.fields.filter((field) => field?.enabled !== false);
}

function rawText(model) {
  return model.raw ?? model.text ?? model.content ?? model.value;
}

function filePath(file) {
  return typeof file === 'string' ? file : file?.path || file?.id;
}

function validateRequestBody(input) {
  const model = normalizeRequestBody(input);
  const problems = [];
  try {
    if (!model || typeof model !== 'object' || Array.isArray(model)) throw new TypeError('The body must be an object or string.');
    if (!MODES.has(model.mode)) throw new TypeError(`mode must be one of: ${[...MODES].join(', ')}.`);
    validateMediaType(model.mode, model.mediaType);

    if (model.mode === 'raw' && typeof rawText(model) !== 'string') throw new TypeError('raw requires a string raw value.');
    if (model.mode === 'form-urlencoded') {
      for (const field of activeFields(model, model.mode)) {
        const key = field?.name ?? field?.key;
        if (!field || typeof field !== 'object' || Array.isArray(field)
            || typeof key !== 'string' || key.length === 0 || typeof field.value !== 'string') {
          throw new TypeError('Each form-urlencoded field requires string name and value properties.');
        }
      }
    }
    if (model.mode === 'multipart') {
      const fields = Array.isArray(model.fields) ? model.fields : model.multipartFields;
      for (const field of activeFields({ fields }, model.mode)) {
        const name = field?.name ?? field?.key;
        if (!field || typeof field !== 'object' || Array.isArray(field)
            || typeof name !== 'string' || name.length === 0 || /[\r\n"]/.test(name)) {
          throw new TypeError('Each multipart field requires a valid name.');
        }
        const isFile = Object.hasOwn(field, 'file') || field.type === 'file' || field.kind === 'file';
        if (isFile) {
          const file = filePath(field.file ?? field.value);
          if (typeof file !== 'string' || file.length === 0) {
            throw new TypeError('A multipart file field requires a file path.');
          }
        } else if (typeof field.value !== 'string') {
          throw new TypeError('Each multipart text field requires a string value.');
        }
      }
    }
    if (model.mode === 'binary') {
      const file = filePath(model.file ?? model.path ?? model.value);
      if (typeof file !== 'string' || file.length === 0) throw new TypeError('binary requires a file path.');
    }
    if (model.mode === 'graphql') {
      if (typeof model.query !== 'string') throw new TypeError('graphql requires a string query.');
      if (model.operationName != null && typeof model.operationName !== 'string') {
        throw new TypeError('graphql operationName must be a string.');
      }
      if (typeof model.variables === 'string') {
        try { if (model.variables.trim()) JSON.parse(model.variables); } catch {
          throw new TypeError('graphql variables must contain valid JSON.');
        }
      } else if (model.variables != null && (typeof model.variables !== 'object' || Array.isArray(model.variables))) {
        throw new TypeError('graphql variables must be JSON, an object, or null.');
      }
    }
  } catch (error) {
    problems.push(error.message);
  }
  return problems;
}

function validatedModel(input) {
  const model = normalizeRequestBody(input);
  const problems = validateRequestBody(model);
  if (problems.length) throw new TypeError(problems[0]);
  return model;
}

function inferContentType(mode, operation) {
  const supported = requestBodyContentTypes(operation);
  const matches = {
    'form-urlencoded': (type) => type === 'application/x-www-form-urlencoded',
    multipart: (type) => type.startsWith('multipart/'),
    graphql: (type) => type === 'application/json' || type.endsWith('+json'),
    binary: (type) => type === 'application/octet-stream',
  };
  if (matches[mode]) {
    const matching = supported.find((type) => matches[mode](mediaBase(type)));
    if (matching) return matching;
  }
  if (mode === 'raw' && supported.length === 1) return supported[0];
  return {
    none: null,
    raw: 'text/plain; charset=utf-8',
    'form-urlencoded': 'application/x-www-form-urlencoded',
    multipart: 'multipart/form-data',
    binary: 'application/octet-stream',
    graphql: 'application/json',
  }[mode];
}

function finalizeContentType(input, options = {}) {
  const model = normalizeRequestBody(input);
  const explicit = headerValue(options.headers, 'content-type');
  if (explicit) return explicit;
  if (model.mediaType) return model.mediaType;
  if (model.mode === 'raw') {
    const supported = requestBodyContentTypes(options.operation);
    if (supported.length === 1) return supported[0];
    const value = rawText(model);
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed) {
        try {
          JSON.parse(trimmed);
          return 'application/json';
        } catch {
          if (trimmed.startsWith('<') && trimmed.endsWith('>')) return 'application/xml';
          if (/(^|&)[^=&\s]+=[^&\s]*/.test(trimmed)) return 'application/x-www-form-urlencoded';
        }
      }
    }
  }
  return inferContentType(model.mode, options.operation);
}

function requireWithinLimit(buffer, limit, label) {
  if (buffer.length > limit) throw new RangeError(`${label} body is larger than ${limit / (1024 * 1024)} MB.`);
  return buffer;
}

function previewFor(buffer, mode) {
  if (buffer === null) return '';
  if (mode === 'binary' || mode === 'multipart') return `[${mode} data, ${buffer.length} bytes]`;
  const text = buffer.toString('utf8');
  return text.length > 500 ? `${text.slice(0, 500)}…` : text;
}

async function defaultResolveFile(file) {
  const buffer = await fs.promises.readFile(file);
  return { buffer, name: path.basename(file), size: buffer.length, contentType: 'application/octet-stream' };
}

async function resolveFileResult(file, resolveFile) {
  const result = await (resolveFile || defaultResolveFile)(file);
  if (!result || !Buffer.isBuffer(result.buffer)) throw new TypeError('resolveFile must return an object with a buffer.');
  const size = result.size == null ? result.buffer.length : result.size;
  if (!Number.isInteger(size) || size !== result.buffer.length) {
    throw new TypeError('resolveFile size must match the returned buffer length.');
  }
  const name = typeof result.name === 'string' ? result.name : path.basename(file);
  const contentType = typeof result.contentType === 'string' && result.contentType ? result.contentType : 'application/octet-stream';
  if (/[\r\n"]/g.test(name)) throw new TypeError('The resolved file name is invalid.');
  if (!MIME_TYPE.test(contentType.trim())) throw new TypeError('The resolved file contentType is invalid.');
  return {
    buffer: result.buffer,
    name,
    size,
    contentType,
  };
}

function multipartBoundary(injected) {
  const value = typeof injected === 'function' ? injected() : injected;
  const boundary = value == null ? `reqzen-${crypto.randomBytes(18).toString('hex')}` : String(value);
  if (!boundary || /[\r\n"]/.test(boundary) || Buffer.byteLength(boundary) > 70) {
    throw new TypeError('The multipart boundary is invalid.');
  }
  return boundary;
}

function escapeMultipartHeader(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

async function serializeRequestBody(input, options = {}) {
  const model = validatedModel(input);
  const contractBody = options.operation?.definition?.operation?.requestBody;
  if (contractBody?.required === true && model.mode === 'none') {
    throw new TypeError('This operation requires a request body.');
  }
  if (model.mode === 'none') {
    return { body: null, contentType: null, preview: '', metadata: { mode: 'none', size: 0 } };
  }

  let body;
  let contentType = finalizeContentType(model, options);
  const metadata = { mode: model.mode };
  if (model.mode === 'raw') {
    body = requireWithinLimit(Buffer.from(rawText(model), 'utf8'), MAX_TEXT_BYTES, 'raw');
    if (mediaBase(contentType) === 'application/json' || mediaBase(contentType).endsWith('+json')) {
      const text = rawText(model);
      if (text.trim()) {
        try { JSON.parse(text); } catch { throw new TypeError('The JSON request body is not valid.'); }
      }
    }
  } else if (model.mode === 'form-urlencoded') {
    const params = new URLSearchParams();
    for (const field of activeFields(model, model.mode)) params.append(field.name ?? field.key, field.value);
    body = requireWithinLimit(Buffer.from(params.toString(), 'utf8'), MAX_TEXT_BYTES, 'URL-encoded');
  } else if (model.mode === 'graphql') {
    let variables = {};
    if (typeof model.variables === 'string') variables = model.variables.trim() ? JSON.parse(model.variables) : {};
    else if (model.variables !== undefined) variables = model.variables;
    const value = { query: model.query, variables };
    const operationName = model.operationName || require('./graphql/invoke').singleOperationName(model.query);
    if (operationName) value.operationName = operationName;
    body = requireWithinLimit(Buffer.from(JSON.stringify(value), 'utf8'), MAX_TEXT_BYTES, 'GraphQL');
  } else if (model.mode === 'binary') {
    const file = await resolveFileResult(filePath(model.file ?? model.path ?? model.value), options.resolveFile);
    requireWithinLimit(file.buffer, MAX_FILE_BYTES, 'binary');
    body = file.buffer;
    metadata.file = { name: file.name, size: file.size, contentType: file.contentType };
    if (!model.mediaType && !headerValue(options.headers, 'content-type')) contentType = file.contentType;
  } else if (model.mode === 'multipart') {
    if (!mediaBase(contentType).startsWith('multipart/')) {
      throw new TypeError('Multipart bodies require a multipart/* Content-Type.');
    }
    const boundary = multipartBoundary(options.boundary);
    const chunks = [];
    const files = [];
    let size = 0;
    const add = (chunk) => {
      chunks.push(chunk);
      size += chunk.length;
      if (size > MAX_FILE_BYTES) throw new RangeError('multipart body is larger than 8 MB.');
    };
    for (const field of activeFields({ fields: Array.isArray(model.fields) ? model.fields : model.multipartFields }, model.mode)) {
      const name = field.name ?? field.key;
      add(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${escapeMultipartHeader(name)}"`));
      if (Object.hasOwn(field, 'file') || field.type === 'file' || field.kind === 'file') {
        const file = await resolveFileResult(filePath(field.file ?? field.value), options.resolveFile);
        requireWithinLimit(file.buffer, MAX_FILE_BYTES, 'file');
        const filename = field.filename || file.name;
        const fileContentType = field.contentType || file.contentType;
        if (/[\r\n"]/.test(filename)) throw new TypeError('A multipart filename is invalid.');
        if (typeof fileContentType !== 'string' || !MIME_TYPE.test(fileContentType.trim())) {
          throw new TypeError('A multipart file contentType is invalid.');
        }
        add(Buffer.from(`; filename="${escapeMultipartHeader(filename)}"\r\n`));
        add(Buffer.from(`Content-Type: ${fileContentType}\r\n\r\n`));
        add(file.buffer);
        files.push({ name, fileName: field.filename || file.name, size: file.size });
      } else {
        add(Buffer.from('\r\n\r\n'));
        add(Buffer.from(field.value, 'utf8'));
      }
      add(Buffer.from('\r\n'));
    }
    add(Buffer.from(`--${boundary}--\r\n`));
    body = Buffer.concat(chunks, size);
    const [base, ...parameters] = String(contentType || 'multipart/form-data').split(';');
    contentType = [
      base.trim(),
      ...parameters.map((parameter) => parameter.trim()).filter((parameter) =>
        parameter && !parameter.toLowerCase().startsWith('boundary=')),
      `boundary=${boundary}`,
    ].join('; ');
    metadata.boundary = boundary;
    metadata.files = files;
  }

  metadata.size = body.length;
  return { body, contentType, preview: previewFor(body, model.mode), metadata };
}

module.exports = {
  MAX_TEXT_BYTES,
  MAX_FILE_BYTES,
  normalizeRequestBody,
  normalizeBody: normalizeRequestBody,
  requestBodyContentTypes,
  supportedContentTypes: requestBodyContentTypes,
  validateRequestBody,
  validateBody: validateRequestBody,
  finalizeContentType,
  serializeRequestBody,
  serializeBody: serializeRequestBody,
};
