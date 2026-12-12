'use strict';
// reqzen scan <path...> [--rules preset] [--graphql-rules preset] [--service name] [--out snapshot.json]
// Scans project folders with the same scanner the app uses and writes a snapshot a later `run` or `drift` can read.
const fs = require('node:fs');
const path = require('node:path');
const localScan = require('../../lib/localScan');
const scanRules = require('../../lib/scanRules');
const { ConfigError, EXIT } = require('../errors');

async function scan({ positional, flags, cwd }) {
  if (positional.length === 0) throw new ConfigError('Give at least one folder to scan: reqzen scan <path>.');
  let rules;
  if (flags.rules) {
    const preset = scanRules.PRESETS[flags.rules];
    if (!preset) throw new ConfigError(`Unknown rules preset "${flags.rules}". Use one of: ${Object.keys(scanRules.PRESETS).join(', ')}.`);
    rules = preset;
  }
  let graphqlRules;
  if (flags['graphql-rules']) {
    const preset = scanRules.GRAPHQL_PRESETS[flags['graphql-rules']];
    if (!preset) throw new ConfigError(`Unknown GraphQL rules preset "${flags['graphql-rules']}". Use one of: ${Object.keys(scanRules.GRAPHQL_PRESETS).join(', ')}.`);
    graphqlRules = preset;
  }
  const folders = positional.map((p) => path.resolve(cwd, p));
  for (const f of folders) { let st; try { st = fs.statSync(f); } catch { st = null; } if (!st || !st.isDirectory()) throw new ConfigError(`${f} is not a folder.`); }
  const built = localScan.buildFromFolders(folders.map((folder, i) => ({ folder, service: positional.length === 1 && flags.service ? flags.service : '', label: positional[i] })), { rules, graphqlRules });
  const snapshot = JSON.parse(built.text);
  const out = flags.out ? path.resolve(cwd, flags.out) : '';
  if (out) fs.writeFileSync(out, built.text, { encoding: 'utf8', mode: 0o644 });
  const report = {
    command: 'scan',
    sources: (built.report.sources || []).map((s) => ({ source: s.source, service: s.service, operations: s.operations, frameworks: s.frameworks || [], problems: s.problems || [] })),
    services: (snapshot.services || []).map((s) => s.name),
    operationCount: (snapshot.operations || []).length,
    problems: built.report.problems || [],
    ...(out ? { out } : {}),
  };
  return { report, exit: report.operationCount === 0 ? EXIT.FAILED : EXIT.OK };
}

module.exports = { scan };
