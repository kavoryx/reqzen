const { atomicWriteFileSync } = require('./atomicWrite');
const backup = require('./backup');
const { writeJson, readJson, restore, reset, getEvents, clearEvents } = require('./jsonStore');
const { createMigrator } = require('./migrate');

module.exports = {
  atomicWriteFileSync, writeJson, readJson, restore, reset, getEvents, clearEvents, createMigrator,
  listBackups: backup.listBackups, scrubBackups: backup.scrub, backupDirectory: backup.backupDirectory,
};
