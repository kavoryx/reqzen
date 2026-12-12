'use strict';
// reqzen drift <baseline.json> <current.json> [--fail-on breaking|any|none]
// Compares two snapshots with the app's own compare (lib/snapshotMerge.js) and, for GraphQL services that carry a schema, the schema drift
// check (lib/graphql/drift.js). A removed operation, or a GraphQL change that can break a client, is "breaking". Exit code 2 when drift fails the check.
const fs = require('node:fs');
const path = require('node:path');
const { parseSnapshot } = require('../../lib/snapshotValidation');
const merge = require('../../lib/snapshotMerge');
const graphqlDrift = require('../../lib/graphql/drift');
const { ConfigError, EXIT } = require('../errors');

const FAIL_ON = ['breaking', 'any', 'none'];
const rowOf = (op) => ({ operationId: op.operationId, method: String(op.httpMethod || (op.operationType === 'mutation' ? 'POST' : 'GET')).toUpperCase(), path: op.pathTemplate || op.path || op.operationId });

function read(file, cwd, label) {
  let text;
  try { text = fs.readFileSync(path.resolve(cwd, file), 'utf8'); } catch { throw new ConfigError(`The ${label} snapshot ${file} could not be read.`); }
  const parsed = parseSnapshot(text);
  if (parsed.problem) throw new ConfigError(`The ${label} snapshot ${file} is not valid: ${parsed.problem}`);
  return parsed.snapshot;
}

async function drift({ positional, flags, cwd }) {
  const baselineFile = flags.baseline || positional[0];
  const currentFile = flags.current || positional[1];
  if (!baselineFile || !currentFile) throw new ConfigError('Give two snapshots: reqzen drift <baseline.json> <current.json>.');
  const failOn = flags['fail-on'] || 'breaking';
  if (!FAIL_ON.includes(failOn)) throw new ConfigError(`--fail-on must be one of ${FAIL_ON.join(', ')}.`);
  const baseline = read(baselineFile, cwd, 'baseline');
  const current = read(currentFile, cwd, 'current');

  const rows = merge.compare(current, baseline);
  const added = rows.filter((r) => r.category === 'new').map((r) => rowOf(r.operation));
  const changed = rows.filter((r) => r.category === 'changed').map((r) => rowOf(r.operation));
  const seen = new Set(rows.map((r) => r.key));
  const removed = (baseline.operations || []).filter((op) => !seen.has(merge.identityKey(op))).map(rowOf);

  const graphql = [];
  for (const base of baseline.services || []) {
    const now = (current.services || []).find((s) => (s.serviceId && s.serviceId === base.serviceId) || s.name === base.name);
    if (!base.graphqlSchema || !now || !now.graphqlSchema) continue;
    const result = graphqlDrift.compareSchemas(base.graphqlSchema, now.graphqlSchema, {});
    for (const f of result.findings || []) graphql.push({ service: base.name, severity: f.severity, message: f.message || f.reason || f.change || String(f.kind || 'changed'), path: f.path || f.name || '' });
  }
  const breakingGraphql = graphql.filter((f) => f.severity === 'breaking');
  const anyDrift = added.length + changed.length + removed.length + graphql.filter((f) => f.severity !== 'info').length > 0;
  const hasBreaking = removed.length > 0 || breakingGraphql.length > 0;
  const failed = failOn === 'none' ? false : failOn === 'any' ? anyDrift : hasBreaking;
  const report = { command: 'drift', baselineOperations: (baseline.operations || []).length, currentOperations: (current.operations || []).length, added, changed, removed, graphql, drift: anyDrift, breaking: hasBreaking, failOn, failed };
  return { report, exit: failed ? EXIT.DRIFT : EXIT.OK };
}

module.exports = { drift, FAIL_ON };
