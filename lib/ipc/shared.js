// Split from main.js (step S03). IPC handlers and helpers for this area. Shared state and cross-area helpers live on `ctx`.

module.exports = function register(ctx) {
  const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session } = require('electron');
  const fs = require('fs');
  const crypto = require('crypto');
  const storage = require('../storage');
  const aiRedaction = require('../aiRedaction');
  const { parseSnapshot } = require('../snapshotValidation');
  const customFields = require('../customFields');
  const environments = require('../environments');
  const variables = require('../variables');
  const payloads = require('../payloads');
  const library = require('../library');
  const customRequests = require('../customRequests');
  const preferences = require('../preferences');
  // The user's own environments, kept in the app's data folder on this computer. Set once the app is ready.
  ctx.envFile = null;ctx.overridesFile = null;ctx.hiddenFile = null;ctx.variablesFile = null;ctx.payloadsFile = null;ctx.libraryFile = null;ctx.environmentOrderFile = null;ctx.customFile = null;ctx.preferencesFile = null;ctx.historyFile = null;ctx.historyStore = null;ctx.historyStoreError = '';ctx.recentHiddenFile = null;ctx.responseMappingsFile = null;
  const failedResponseMappings = new Map();
  const pickedRequestFiles = new Map();
  const readRecentHidden = () => {
    if (!ctx.recentHiddenFile) return [];
    try {
      const rows = storage.readJson(ctx.recentHiddenFile);
      return Array.isArray(rows) ? rows.filter((value) => typeof value === 'string').slice(-2000) : [];
    } catch {
      return [];
    }
  };
  const saveRecentHidden = (rows) => {
    storage.writeJson(ctx.recentHiddenFile, [...new Set(rows)].slice(-2000));
  };
  const recentKey = (entry) => require('../operationIdentity').recentKeyOf(entry.workspaceId, entry.operation);
  const savedCustomRequests = () => (ctx.customFile ? customRequests.load(ctx.customFile) : []);
  const savedPreferences = () => (ctx.preferencesFile ? preferences.load(ctx.preferencesFile) : { ...preferences.DEFAULTS });ctx.tokenSourcesFile = null;ctx.confirmationsFile = null;ctx.githubCacheDir = null;ctx.scanRulesFile = null;ctx.graphqlRulesFile = null;ctx.scanRulesSelectionFile = null;ctx.consentFile = null;ctx.docsFile = null;ctx.githubClonesDir = null;ctx.docSettingsFile = null;
  const providerApiKeys = { claude: '', openai: '' };
  const savedLibrary = () => (ctx.libraryFile ? library.load(ctx.libraryFile) : library.sanitizeStore({}));
  const reconcileSavedLibrary = (operations) => {
    if (!ctx.libraryFile) return savedLibrary();
    return library.save(ctx.libraryFile, library.reconcileStore(savedLibrary(), operations || []));
  };
  const savedPayloads = () => (ctx.payloadsFile ? payloads.load(ctx.payloadsFile) : {});
  // Shared variables such as productId, kept on this computer.
  const savedVariables = () => {
    const saved = ctx.variablesFile ? variables.load(ctx.variablesFile) : [];
    aiRedaction.registerSensitiveValues(saved);
    return saved;
  };
  const knownEnvironmentIds = () => currentView().environments.map((e) => e.environmentId);
  const yourEnvironments = () => (ctx.envFile ? environments.load(ctx.envFile) : []);
  // Address overrides for built-in (snapshot) environments, keyed by environment id.
  const overrides = () => (ctx.overridesFile ? environments.loadOverrides(ctx.overridesFile) : {});

  // Built-in environments removed from the list on this computer. The snapshot file itself is not changed.
  const hiddenIds = () => {
    try {
      const list = storage.readJson(ctx.hiddenFile);
      return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : [];
    } catch {
      return [];
    }
  };

  function readWorkspaceSnapshots() {
    if (!ctx.workspaceSnapshotsFile || !fs.existsSync(ctx.workspaceSnapshotsFile)) return [];
    try {
      const saved = storage.readJson(ctx.workspaceSnapshotsFile);
      const rows = Array.isArray(saved) ? saved : [];
      return rows.flatMap((item) => {
        if (!item || typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.text !== 'string') return [];
        const parsed = parseSnapshot(item.text);
        return parsed.problem ? [] : [{ ...item, text: JSON.stringify(parsed.snapshot) }];
      }).slice(-25);
    } catch {
      return [];
    }
  }

  function saveWorkspaceSnapshots(items) {
    if (!ctx.workspaceSnapshotsFile) return;
    storage.writeJson(ctx.workspaceSnapshotsFile, items.slice(-25));
  }

  function workspaceOperations() {
    return readWorkspaceSnapshots().flatMap((item) => {
      const parsed = ctx.safeParse(item.text);
      return parsed && Array.isArray(parsed.operations) ? parsed.operations : [];
    });
  }

  function workspaceSnapshotSummary(item) {
    const parsed = ctx.safeParse(item.text);
    return {
      id: item.id,
      name: item.name,
      createdAt: item.createdAt || '',
      operationCount: Array.isArray(parsed?.operations) ? parsed.operations.length : 0,
      serviceCount: Array.isArray(parsed?.services) ? parsed.services.length : 0,
    };
  }

  /**
   * Remembers a snapshot. A name the person chose (`userNamed`) is never replaced by the automatic one: scanning the
   * same projects again keeps it, also when the content changed (the new snapshot takes the name of the earlier one
   * with the same `scanKey`, the list of scanned projects).
   */
  const replaceOlderScans = () => { try { return ctx.savedPreferences().rescanMode === 'replace'; } catch { return false; } };

  function rememberWorkspaceSnapshot(name, text, { scanKey = '' } = {}) {
    if (!ctx.workspaceSnapshotsFile) return null;
    const parsed = parseSnapshot(text);
    if (parsed.problem) return null;
    const canonicalText = JSON.stringify(parsed.snapshot);
    const hash = crypto.createHash('sha256').update(canonicalText).digest('hex').slice(0, 20);
    const items = readWorkspaceSnapshots();
    const existing = items.find((item) => item.id === hash || item.text === canonicalText);
    const replace = replaceOlderScans();
    // Replacing: the newest earlier scan of the same projects hands its name over, chosen or automatic.
    const earlierScans = !existing && scanKey ? items.filter((item) => item.scanKey === scanKey) : [];
    const earlier = !existing && scanKey ? (replace ? earlierScans[earlierScans.length - 1] : items.find((item) => item.userNamed === true && item.scanKey === scanKey)) || null : null;
    const item = existing || { id: hash, name: earlier ? earlier.name : name, text: canonicalText, createdAt: new Date().toISOString(), ...(earlier && earlier.userNamed === true ? { userNamed: true } : {}) };
    if (scanKey) item.scanKey = scanKey;
    if (!existing && replace && earlierScans.length > 0) {
      const gone = new Set(earlierScans.map((row) => row.id));
      items.splice(0, items.length, ...items.filter((row) => !gone.has(row.id)));
    }
    if (!existing) items.push(item);
    else {
      if (existing.name !== name && existing.userNamed !== true) existing.name = name;
      existing.text = canonicalText;
    }
    saveWorkspaceSnapshots(items);
    return item;
  }

  /** The name a person can give a source: one line, 1 to 80 characters. Returns null when it cannot be used. */
  function cleanSourceName(value) {
    if (typeof value !== 'string') return null;
    // eslint-disable-next-line no-control-regex
    const name = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
    return name.length >= 1 && name.length <= 80 ? name : null;
  }

  function renameWorkspaceSnapshot(id, value) {
    const name = cleanSourceName(value);
    if (name === null) return { ok: false, problems: ['Enter a name of 1 to 80 characters.'] };
    const items = readWorkspaceSnapshots();
    const item = items.find((row) => row.id === id);
    if (!item) return { ok: false, problems: ['That source is no longer available.'] };
    if (items.some((row) => row.id !== id && row.name.toLowerCase() === name.toLowerCase())) {
      return { ok: false, problems: ['Another source already has this name. Choose a different one.'] };
    }
    item.name = name;
    item.userNamed = true;
    saveWorkspaceSnapshots(items);
    // The copy kept for the next start carries the name too.
    if (ctx.activeSnapshotId === id) ctx.saveLastSnapshot(name, item.text);
    return { ok: true, snapshot: workspaceSnapshotSummary(item) };
  }

  function activateWorkspaceSnapshot(id) {
    const item = readWorkspaceSnapshots().find((row) => row.id === id);
    if (!item) return null;
    let parsed = ctx.withKnownEnvironments(ctx.safeParse(item.text));
    if (!parsed) return null;
    if (item.customMetadata) {
      parsed = customFields.applyMetadata(
        parsed,
        item.customMetadata.definitions,
        item.customMetadata.values,
        item.customMetadata.apiFieldDefinitions,
      );
    }
    ctx.openSnapshot = parsed;
    ctx.activeSnapshotId = item.id;
    ctx.rememberEnvironments(parsed);
    ctx.saveLastSnapshot(item.name, item.text);
    return { ...workspaceSnapshotSummary(item), text: JSON.stringify(parsed) };
  }

  function removeWorkspaceSnapshot(id) {
    const before = readWorkspaceSnapshots();
    const selectedId = before.some((item) => item.id === id) ? id : ctx.activeSnapshotId;
    const removed = before.find((item) => item.id === selectedId);
    if (!removed) return { ok: false, problems: ['Choose a workspace snapshot to remove.'] };
    const left = before.filter((item) => item.id !== selectedId);
    saveWorkspaceSnapshots(left);
    if (ctx.activeSnapshotId === selectedId) {
      const next = left[left.length - 1];
      if (next) activateWorkspaceSnapshot(next.id);
      else {
        ctx.activeSnapshotId = '';
        ctx.openSnapshot = null;
        try {
          if (ctx.lastSnapshotFile && fs.existsSync(ctx.lastSnapshotFile)) fs.unlinkSync(ctx.lastSnapshotFile);
        } catch (error) {
          return { ok: false, problems: [error instanceof Error ? error.message : 'The active snapshot could not be cleared.'] };
        }
      }
    }
    reconcileSavedLibrary(workspaceOperations());
    let environmentCacheRemoved = false;
    if (left.length === 0 && ctx.envCacheFile && fs.existsSync(ctx.envCacheFile)) {
      try {
        fs.unlinkSync(ctx.envCacheFile);
        environmentCacheRemoved = true;
      } catch {
        environmentCacheRemoved = false;
      }
    }
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send('snapshot:removed', { id: selectedId });
    return { ok: true, removedId: selectedId, activeId: ctx.activeSnapshotId, environmentCacheRemoved };
  }

  const saveHiddenIds = (ids) => {
    storage.writeJson(ctx.hiddenFile, ids);
  };
  // The built-in environments of the open snapshot that are still listed.
  const visibleBuiltIn = () => {
    const hidden = hiddenIds();
    return ((ctx.openSnapshot && ctx.openSnapshot.environments) || []).filter((e) => !hidden.includes(e.environmentId));
  };

  // What the open snapshot allows, plus the user's environments. Runs are checked against this view.
  function currentView() {
    const merged = environments.mergeEnvironments(visibleBuiltIn(), yourEnvironments(), overrides());
    const ordered = ctx.environmentOrderFile
      ? environments.reorder(merged, environments.loadOrder(ctx.environmentOrderFile).filter((id) =>
        merged.some((environment) => environment.environmentId === id)))
      : merged;
    return {
      ...ctx.openSnapshot,
      environments: ordered,
    };
  }
  Object.assign(ctx, { removeWorkspaceSnapshot, currentView, savedVariables, rememberWorkspaceSnapshot, renameWorkspaceSnapshot, cleanSourceName, reconcileSavedLibrary, workspaceOperations, readWorkspaceSnapshots, saveWorkspaceSnapshots, activateWorkspaceSnapshot, workspaceSnapshotSummary, pickedRequestFiles, readRecentHidden, recentKey, saveRecentHidden, failedResponseMappings, knownEnvironmentIds, providerApiKeys, yourEnvironments, overrides, hiddenIds, saveHiddenIds, savedPayloads, savedLibrary, savedPreferences, savedCustomRequests });
};
