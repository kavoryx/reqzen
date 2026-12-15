// Settings › Data (S17): list, restore and reset the app's JSON stores by *name*. The renderer never sends file paths;
// names are checked against a fixed allow-list built from the app's own file locations.
const path = require('path');
const storage = require('./index');

const LABELS = {
  preferences: 'Preferences',
  library: 'Library (favourites and collections)',
  'custom-requests': 'Saved requests',
  environments: 'Environments',
  variables: 'Variables',
  confirmations: 'Send confirmations',
  'scan-rules': 'Scan rules',
  'graphql-rules': 'GraphQL scan rules',
  'scan-rules-selection': 'Chosen scan rule presets',
  consent: 'Consent answers',
  'token-types': 'Token types',
  'ai-settings': 'AI and documentation settings',
  'request-history': 'Request history',
};

/** The allow-list: store name -> file path, from the shared context. */
function storeMap(ctx) {
  return {
    preferences: ctx.preferencesFile,
    library: ctx.libraryFile,
    'custom-requests': ctx.customFile,
    environments: ctx.envFile,
    variables: ctx.variablesFile,
    confirmations: ctx.confirmationsFile,
    'scan-rules': ctx.scanRulesFile,
    'graphql-rules': ctx.graphqlRulesFile,
    'scan-rules-selection': ctx.scanRulesSelectionFile,
    consent: ctx.consentFile,
    'token-types': ctx.tokenSourcesFile,
    'ai-settings': ctx.docSettingsFile,
    'request-history': ctx.historyFile,
  };
}

function fileFor(map, name) {
  if (typeof name !== 'string' || !Object.prototype.hasOwnProperty.call(map, name) || !map[name]) throw new Error('That data store is not available.');
  return map[name];
}

function listStores(map) {
  const fs = require('fs');
  return Object.keys(map).filter((name) => map[name]).map((name) => ({
    name,
    label: LABELS[name] || name,
    exists: fs.existsSync(map[name]),
    backups: storage.listBackups(map[name]).map((b) => ({ id: b.id, kind: b.kind, modified: b.modified, size: b.size })),
  }));
}

function restoreStore(map, name, backupId) {
  storage.restore(fileFor(map, name), String(backupId));
  return { name, backupId };
}

function resetStore(map, name) {
  storage.reset(fileFor(map, name));
  return { name };
}

/** Recent storage events, with file names only (the log already stores base names). */
function recentEvents() {
  return storage.getEvents().slice(-50).reverse().map((e) => ({ time: e.time, type: e.type, file: path.basename(e.file), detail: e.detail }));
}

module.exports = { storeMap, listStores, restoreStore, resetStore, recentEvents, STORE_NAMES: Object.keys(LABELS) };
