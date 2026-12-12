// Consistency lints for merged GraphQL operations (step S25, doc 06 section 3.5). Pure functions: no I/O, never throw.
//
//   lintOperations(operations, { sdlDiagnostics, expectPermissions }) -> [{ id, severity, message, operation, file, line }]
//   attachLints(operations, lints) copies each lint onto its operation's `lints` list.
//
// Lints that need a resolver (permissions, nullability) are skipped for fields that have none; the merge reports those
// fields as "schema-field-without-resolver".

const LINT_IDS = ['schema-optional-code-required', 'schema-required-code-nullable', 'resolver-without-permission', 'dynamic-permission', 'nested-permission-stricter', 'internal-query-exposed', 'duplicate-field'];

function lintOperations(operations, { sdlDiagnostics = [], expectPermissions = true } = {}) {
  const lints = [];
  const add = (id, severity, message, op, file, line) => lints.push({ id, severity, message, operation: op ? op.operationId : null, file: file || (op && op.source && op.source.file) || '', line: line || (op && op.source && op.source.line) || 0 });
  for (const op of Array.isArray(operations) ? operations : []) {
    if (!op || typeof op !== 'object') continue;
    const resolver = op.resolver;
    const permissions = Array.isArray(op.permissions) ? op.permissions : [];
    if (resolver) {
      for (const codeArg of resolver.args || []) {
        const schemaArg = (op.arguments || []).find((a) => a.name === codeArg.name);
        if (!schemaArg) continue;
        if (!schemaArg.required && codeArg.required === true) add('schema-optional-code-required', 'warning', `${op.operationId}: the schema says "${codeArg.name}" is optional but the resolver requires it. Calls without it will fail.`, op);
        if (schemaArg.required && codeArg.required === false) add('schema-required-code-nullable', 'info', `${op.operationId}: the schema requires "${codeArg.name}" but the resolver accepts null.`, op);
      }
      if (expectPermissions && permissions.length === 0 && !op.dynamicPermission) add('resolver-without-permission', 'warning', `${op.operationId}: the resolver has no permission annotation.`, op);
      if (op.dynamicPermission) add('dynamic-permission', 'info', `${op.operationId}: the permission is computed at runtime, so it cannot be listed.`, op);
      for (const nested of op.nestedFieldPermissions || []) {
        const stricter = (nested.permissions || []).filter((p) => !permissions.includes(p));
        if (stricter.length > 0 && permissions.length > 0) add('nested-permission-stricter', 'warning', `${op.operationId}: selecting ${nested.path} needs ${stricter.join(', ')}, which the operation itself does not require. The call may return an access error.`, op, nested.source && nested.source.file, nested.source && nested.source.line);
      }
    }
    if (op.schemaVisibility) add('internal-query-exposed', 'info', `${op.operationId}: the schema comment says this is ${op.schemaVisibility === 'HIDDEN' ? 'hidden' : 'internal'}, but it is part of the schema.`, op, op.schemaSource && op.schemaSource.file, op.schemaSource && op.schemaSource.line);
  }
  for (const d of Array.isArray(sdlDiagnostics) ? sdlDiagnostics : []) {
    if (/declared twice|defined twice|already defined/.test(d.message || '')) add('duplicate-field', 'warning', d.message, null, d.file, d.line);
  }
  return lints;
}

function attachLints(operations, lints) {
  for (const op of operations) op.lints = lints.filter((l) => l.operation === op.operationId);
  return operations;
}

module.exports = { lintOperations, attachLints, LINT_IDS };
