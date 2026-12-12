// Versioned migrations for stored JSON files. The version of each store is kept in one small file (the "meta" file), so
// the stores themselves stay plain JSON. A migration is a pure function from the old data to the new data.
const fs = require('fs');
const { atomicWriteFileSync } = require('./atomicWrite');
const { writeJson, readJson } = require('./jsonStore');
const backup = require('./backup');

function readMeta(metaFile) {
  try {
    const data = JSON.parse(fs.readFileSync(metaFile, 'utf8'));
    return data && typeof data.stores === 'object' && data.stores ? data : { schema: 1, stores: {} };
  } catch {
    return { schema: 1, stores: {} };
  }
}

/**
 * stores: { name: { file, version, migrations: [{ from, to, up(data) }] } }  — `version` is the latest version the app expects.
 * A store without an entry in the meta file is at version 0.
 */
function createMigrator({ metaFile, stores }) {
  function pathFor(entry, from) {
    const steps = [];
    let at = from;
    while (at < entry.version) {
      const step = (entry.migrations || []).find((m) => m.from === at);
      if (!step) throw new Error(`No migration from version ${at}.`);
      steps.push(step);
      at = step.to;
    }
    return steps;
  }

  function plan() {
    const meta = readMeta(metaFile);
    return Object.entries(stores).map(([name, entry]) => {
      const from = (meta.stores[name] && meta.stores[name].version) || 0;
      return { name, from, to: entry.version, steps: from < entry.version ? pathFor(entry, from).map((s) => `${s.from}->${s.to}`) : [] };
    });
  }

  /** Runs every pending migration. With dryRun nothing is written. Returns one row per store. */
  function run({ dryRun = false } = {}) {
    const meta = readMeta(metaFile);
    const report = [];
    for (const [name, entry] of Object.entries(stores)) {
      const from = (meta.stores[name] && meta.stores[name].version) || 0;
      const row = { name, from, to: entry.version, status: 'current', changed: false, error: '' };
      report.push(row);
      if (from >= entry.version) continue;
      try {
        const steps = pathFor(entry, from);
        let data;
        let exists = true;
        try { data = readJson(entry.file); } catch (error) { if (error && error.code === 'ENOENT') exists = false; else throw error; }
        let next = data;
        if (exists) {
          const before = JSON.stringify(data);
          for (const step of steps) next = step.up(JSON.parse(JSON.stringify(next)));
          if (JSON.stringify(next) === undefined) throw new Error('A migration returned a value that cannot be saved.');
          row.changed = JSON.stringify(next) !== before;
          row.sizeBefore = before.length;
          row.sizeAfter = JSON.stringify(next).length;
        }
        row.status = dryRun ? 'would-migrate' : 'migrated';
        if (!dryRun) {
          if (exists) {
            backup.snapshotNamed(entry.file, `before-v${from}-to-v${entry.version}`);
            writeJson(entry.file, next);
          }
          meta.stores[name] = { version: entry.version };
        }
      } catch (error) {
        row.status = 'failed';
        row.error = error && error.message ? error.message : String(error);
      }
    }
    if (!dryRun && report.some((r) => r.status === 'migrated')) {
      atomicWriteFileSync(metaFile, JSON.stringify(meta, null, 2));
    }
    return report;
  }

  return { plan, run };
}

module.exports = { createMigrator, readMeta };
