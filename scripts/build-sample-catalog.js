#!/usr/bin/env node
'use strict';
// Builds lib/sample/catalog.json by scanning the bundled sample project with the real scanner (step S41).
// Run `node scripts/build-sample-catalog.js` after changing lib/sample/project. `--check` fails when the file is out of date.
const fs = require('node:fs');
const path = require('node:path');
const scanRules = require('../lib/scanRules');
const { buildFromFolders } = require('../lib/localScan');

const root = path.join(__dirname, '..', 'lib', 'sample');
const out = path.join(root, 'catalog.json');

function build() {
  const graphqlRules = scanRules.validate(scanRules.GRAPHQL_PRESETS['graphql-dgs']).value;
  const built = buildFromFolders([{ folder: path.join(root, 'project', 'shop-service'), service: 'shop-service', label: 'shop-service' }], { graphqlRules });
  const snapshot = JSON.parse(built.text);
  // Fixed values, so the file does not change from run to run. The environments are added when the sample starts (the port is random).
  snapshot.exportedAt = '2026-01-01T00:00:00.000Z';
  snapshot.exportedBy = 'Reqzen sample workspace';
  snapshot.environments = [];
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}

if (require.main === module) {
  const text = build();
  if (process.argv.includes('--check')) {
    const current = fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '';
    if (current !== text) { console.error('lib/sample/catalog.json is out of date. Run: node scripts/build-sample-catalog.js'); process.exit(1); }
    console.log('lib/sample/catalog.json is up to date.');
  } else { fs.writeFileSync(out, text); console.log(`Wrote ${path.relative(process.cwd(), out)} (${text.length} bytes).`); }
}
module.exports = { build };
