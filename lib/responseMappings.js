const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { sensitiveName } = require('./aiRedaction');
const { MAX_VALUE_CHARS } = require('./variables');

function validate(input, variables, environments) {
  const problems = [];
  const workspaceId = typeof input?.workspaceId === 'string' ? input.workspaceId : '';
  const operationId = typeof input?.operationId === 'string' ? input.operationId : '';
  const variableId = typeof input?.variableId === 'string' ? input.variableId : '';
  const environmentId = typeof input?.environmentId === 'string' ? input.environmentId : '';
  const segments = Array.isArray(input?.segments) ? input.segments : [];
  if (!operationId) problems.push('Choose a source request.');
  if (!variables.some((variable) => variable.id === variableId)) problems.push('Choose an existing variable.');
  if (!environments.includes(environmentId)) problems.push('Choose an available environment.');
  if (!segments.length || segments.length > 50 || segments.some((segment) =>
    typeof segment !== 'string' || !segment || segment.length > 200 || sensitiveName(segment)
      || ['__proto__', 'constructor', 'prototype'].includes(segment))) {
    problems.push('Choose a non-sensitive JSON response property.');
  }
  return { problems, value: { workspaceId, operationId, variableId, environmentId, segments } };
}

function load(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(data)) throw new Error('Response mappings have an invalid format.');
    return data;
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function save(file, mappings) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(mappings, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, file);
  } catch (error) {
    try { fs.unlinkSync(temporary); } catch (cleanupError) {
      if (cleanupError.code !== 'ENOENT') throw new AggregateError([error, cleanupError], 'Could not save response mappings or remove the temporary file.');
    }
    throw error;
  }
}

function extract(body, segments) {
  let value;
  try {
    value = JSON.parse(body);
  } catch {
    return { error: 'The response is not valid JSON.' };
  }
  for (const segment of segments) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, segment)) {
      return { error: 'The configured response property was not found.' };
    }
    value = value[segment];
  }
  if (!['string', 'number', 'boolean'].includes(typeof value)) {
    return { error: 'The configured response property must be a scalar value.' };
  }
  const text = String(value);
  if (!text || text.length > MAX_VALUE_CHARS || text.includes('[REDACTED]')) {
    return { error: 'The response value is empty, redacted, or too large for a variable.' };
  }
  return { value: text };
}

function update(mappings, variables, context) {
  let nextVariables = variables.map((variable) => ({ ...variable, byEnvironment: { ...variable.byEnvironment } }));
  const warnings = [];
  const nextMappings = mappings.map((mapping) => {
    if (mapping.workspaceId !== context.workspaceId || mapping.operationId !== context.operationId
      || mapping.environmentId !== context.environmentId) return mapping;
    const variable = nextVariables.find((item) => item.id === mapping.variableId);
    const result = variable ? extract(context.body, mapping.segments) : { error: 'The mapped variable no longer exists.' };
    if (result.error) {
      warnings.push(`${variable?.name || 'Variable'}: ${result.error}`);
      return { ...mapping, lastError: result.error };
    }
    nextVariables = nextVariables.map((item) => item.id === mapping.variableId
      ? { ...item, byEnvironment: { ...item.byEnvironment, [mapping.environmentId]: result.value } }
      : item);
    return { ...mapping, lastError: '' };
  });
  return { mappings: nextMappings, variables: nextVariables, warnings };
}

module.exports = { validate, load, save, extract, update };
