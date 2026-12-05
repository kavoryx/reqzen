const { parseSnapshot } = require('./snapshotValidation');

function normalizePath(value) {
  const path = String(value || '').trim();
  const noQuery = path.split(/[?#]/, 1)[0];
  const normalized = noQuery.replace(/\{[^/}]+\}/g, '{}').replace(/\/+/g, '/');
  return normalized.length > 1 ? normalized.replace(/\/$/, '') : normalized || '/';
}

function identity(operation) {
  return {
    serviceId: String(operation.serviceId || ''),
    serviceName: String(operation.serviceName || ''),
    method: String(operation.httpMethod || '').toUpperCase(),
    path: normalizePath(operation.pathTemplate),
    version: String(operation.contractVersion || ''),
  };
}

const identityKey = (operation) => JSON.stringify(identity(operation));

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

const fingerprint = (operation) => JSON.stringify(stable(operation));

function compare(source, destination) {
  const destinationByKey = new Map();
  for (const operation of destination.operations || []) {
    const key = identityKey(operation);
    const current = destinationByKey.get(key) || [];
    current.push(operation);
    destinationByKey.set(key, current);
  }
  const sourceByKey = new Map();
  for (const operation of source.operations || []) {
    const key = identityKey(operation);
    const current = sourceByKey.get(key) || [];
    current.push(operation);
    sourceByKey.set(key, current);
  }
  return (source.operations || []).map((operation, index) => {
    const key = identityKey(operation);
    const destinationMatches = destinationByKey.get(key) || [];
    const sourceMatches = sourceByKey.get(key) || [];
    const idCollisions = (destination.operations || []).filter((item) =>
      item.operationId === operation.operationId && identityKey(item) !== key);
    const collision = sourceMatches.length > 1 || destinationMatches.length > 1 || idCollisions.length > 0;
    return {
      index,
      key,
      identity: identity(operation),
      operation,
      category: collision ? 'collision' : destinationMatches.length === 0
        ? 'new' : fingerprint(destinationMatches[0]) === fingerprint(operation) ? 'existing' : 'changed',
      destinationOperation: destinationMatches.length === 1 ? destinationMatches[0] : null,
    };
  });
}

function merge(source, destination, actions) {
  const plan = compare(source, destination);
  const selected = Array.isArray(actions) ? actions : [];
  const actionByIndex = new Map(selected.map((row) => [Number(row.index), row.action]));
  const operations = structuredClone(destination.operations || []);
  const services = structuredClone(destination.services || []);
  const additions = [];
  const updates = [];
  const skipped = [];

  for (const row of plan) {
    const action = actionByIndex.get(row.index) || 'skip';
    if (!['add', 'update', 'skip'].includes(action) || row.category === 'collision') {
      skipped.push(row);
      continue;
    }
    if (action === 'add' && row.category === 'new') {
      operations.push(structuredClone(row.operation));
      additions.push(row.operation);
      continue;
    }
    if (action === 'update' && row.category === 'changed' && row.destinationOperation) {
      const position = operations.findIndex((item) => identityKey(item) === row.key
        && item.operationId === row.destinationOperation.operationId);
      if (position < 0) throw new Error('The destination changed during merge. Compare the snapshots again.');
      operations[position] = {
        ...structuredClone(row.operation),
        operationId: row.destinationOperation.operationId,
      };
      updates.push(row.operation);
      continue;
    }
    skipped.push(row);
  }

  for (const operation of [...additions, ...updates]) {
    if (!services.some((service) => service.serviceId === operation.serviceId
      || (!operation.serviceId && service.name === operation.serviceName))) {
      const sourceService = (source.services || []).find((service) =>
        service.serviceId === operation.serviceId || service.name === operation.serviceName);
      if (sourceService) services.push(structuredClone(sourceService));
    }
  }

  const snapshot = { ...structuredClone(destination), services, operations };
  const validation = parseSnapshot(JSON.stringify(snapshot));
  if (validation.problem) throw new Error(validation.problem);
  return { snapshot: validation.snapshot, additions: additions.length, updates: updates.length, skipped: skipped.length };
}

module.exports = { normalizePath, identity, identityKey, compare, merge };
