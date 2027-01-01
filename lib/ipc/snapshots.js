// Split from main.js (step S03). IPC handlers and helpers for this area. Shared state and cross-area helpers live on `ctx`.

module.exports = function register(ctx) {
  const { AppError } = require('../errors/AppError');
  const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session } = require('electron');
  const fs = require('fs');
  const path = require('path');
  const storage = require('../storage');
  const aiRedaction = require('../aiRedaction');
  const { parseSnapshot } = require('../snapshotValidation');
  const customFields = require('../customFields');
  const variables = require('../variables');
  const tokenTypes = require('../tokenTypes');
  const snapshotMerge = require('../snapshotMerge');
  // The snapshot that is open. Kept here so the allow-list comes from the file, not from the page.
  ctx.openSnapshot = null;

  // The only channel the page has: pick a snapshot file and return its text.
  // A catalogue file may carry token types (names and settings, never values). The ones this computer does not have yet are
  // added; a name already in use is skipped. Returns the saved list, or null when nothing was added.
  function importSnapshotTokenTypes(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.tokenTypes) || snapshot.tokenTypes.length === 0 || !ctx.tokenSourcesFile) return null;
    const envIdByName = Object.fromEntries((snapshot.environments || []).map((e) => [String(e.name).toLowerCase(), e.environmentId]));
    const merged = tokenTypes.mergeRows(ctx.savedTokenTypes(), snapshot.tokenTypes, envIdByName);
    return { types: ctx.tokenTypesForWindow(tokenTypes.save(ctx.tokenSourcesFile, merged.types, ctx.secrets)), skipped: merged.skipped };
  }

  function importSnapshotVariables(snapshot) {
    if (!snapshot || !Array.isArray(snapshot.variables) || snapshot.variables.length === 0 || !ctx.variablesFile) return null;
    const available = new Set(ctx.currentView().environments.map((env) => env.environmentId));
    const envIds = (snapshot.environments || []).map((env) => env.environmentId).filter((id) => available.has(id));
    const merged = variables.mergeRows(ctx.savedVariables(), snapshot.variables, envIds);
    aiRedaction.registerSensitiveValues(merged.variables);
    variables.save(ctx.variablesFile, merged.variables);
    return merged;
  }

  // Opens snapshot text as the active snapshot. The file picker and the sample workspace both come through here.
  function openSnapshotText(name, text, options) {
    const parsedFile = parseSnapshot(text, { showAllFields: true });
    const problem = parsedFile.problem;
    if (problem) throw new Error(problem);
    ctx.openSnapshot = parsedFile.snapshot;
    rememberEnvironments(ctx.openSnapshot);
    const types = options && options.compareOnly === true ? null : importSnapshotTokenTypes(ctx.openSnapshot);
    const importedVariables = options && options.compareOnly === true ? null : importSnapshotVariables(ctx.openSnapshot);
    const workspaceItem = ctx.rememberWorkspaceSnapshot(name, text);
    if (workspaceItem) ctx.activeSnapshotId = workspaceItem.id;
    if (workspaceItem && workspaceItem.customMetadata) {
      ctx.openSnapshot = customFields.applyMetadata(
        ctx.openSnapshot,
        workspaceItem.customMetadata.definitions,
        workspaceItem.customMetadata.values,
        workspaceItem.customMetadata.apiFieldDefinitions,
      );
    }
    ctx.reconcileSavedLibrary(ctx.workspaceOperations());
    const activeText = JSON.stringify(ctx.openSnapshot);
    saveLastSnapshot(name, activeText);
    return { id: workspaceItem?.id || '', name, text: activeText, types: types?.types || null,
      skipped: [...(types?.skipped || []), ...(importedVariables?.skipped || [])] };
  }
  ctx.openSnapshotText = openSnapshotText;

  ipcMain.handle('snapshot:open', async (event, options) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const choice = await dialog.showOpenDialog(win, {
      title: 'Open API snapshot',
      properties: ['openFile'],
      filters: [{ name: 'API snapshot', extensions: ['json'] }],
    });
    if (choice.canceled || choice.filePaths.length === 0) {
      return null;
    }
    const file = choice.filePaths[0];
    const size = fs.statSync(file).size;
    if (size > ctx.MAX_SNAPSHOT_BYTES) {
      throw new AppError('E_SNAPSHOT_TOO_LARGE', { message: 'The snapshot is larger than 50 MB.' });
    }
    const text = fs.readFileSync(file, 'utf8');
    return openSnapshotText(path.basename(file), text, options);
  });

  // Also used by the workspace import (step S67), so edits arriving from a folder are saved the same way.
  const saveCustomMetadata = (input) => {
    if (!ctx.openSnapshot || !ctx.activeSnapshotId || !ctx.workspaceSnapshotsFile) return { ok: false, problem: 'Open a saved snapshot first.' };
    try {
      const updated = customFields.applyMetadata(
        ctx.openSnapshot, input && input.definitions, input && input.values, input && input.apiFieldDefinitions,
      );
      const items = ctx.readWorkspaceSnapshots();
      const item = items.find((entry) => entry.id === ctx.activeSnapshotId);
      if (!item) return { ok: false, problem: 'The active snapshot is no longer available.' };
      item.customMetadata = {
        definitions: updated.customFieldDefinitions,
        values: Object.fromEntries(updated.operations.map((operation) => [operation.operationId, operation.customFields])),
        apiFieldDefinitions: updated.apiFieldDefinitions,
      };
      ctx.saveWorkspaceSnapshots(items);
      ctx.openSnapshot = updated;
      saveLastSnapshot(item.name, JSON.stringify(updated));
      return { ok: true, text: JSON.stringify(updated) };
    } catch (error) {
      return { ok: false, problem: error instanceof Error ? error.message : 'Custom fields could not be saved.' };
    }
  };
  ctx.saveCustomMetadata = saveCustomMetadata;
  ipcMain.handle('snapshot:saveCustomFields', (_event, input) => saveCustomMetadata(input));// The last snapshot is copied into the app's data folder, so startup can load it without asking again, even if the
  // original file has moved. Only the most recent one is kept, and it is replaced when another file is opened.
  ctx.lastSnapshotFile = null;ctx.workspaceSnapshotsFile = null;ctx.activeSnapshotId = '';// The environments of the last snapshot that had any. A source scan has none of its own, so they are kept here and given
  // to the scan, so the token panel still lists them after a restart.
  ctx.envCacheFile = null;

  function knownEnvironments() {
    try {
      const list = storage.readJson(ctx.envCacheFile);
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  function rememberEnvironments(snapshot) {
    if (!ctx.envCacheFile || !snapshot || !Array.isArray(snapshot.environments) || snapshot.environments.length === 0) return;
    try {
      storage.writeJson(ctx.envCacheFile, snapshot.environments, { pretty: false, backups: false });
    } catch {
      // Not kept; the environments of this snapshot are still used for this session.
    }
  }

  function forgetKnownEnvironment(id) {
    if (!ctx.envCacheFile) return;
    const left = knownEnvironments().filter((e) => e && e.environmentId !== id);
    try {
      storage.writeJson(ctx.envCacheFile, left, { pretty: false, backups: false });
    } catch {
      // The hidden list still keeps it out of the app.
    }
  }

  function withKnownEnvironments(snapshot) {
    if (snapshot && Array.isArray(snapshot.environments) && snapshot.environments.length === 0) {
      const known = knownEnvironments();
      if (known.length > 0) snapshot.environments = known;
    }
    return snapshot;
  }

  function saveLastSnapshot(name, text) {
    if (!ctx.lastSnapshotFile) return;
    try {
      storage.writeJson(ctx.lastSnapshotFile, { name, text }, { pretty: false, backups: false });
    } catch {
      // Not saving the copy is not fatal: the user can open the file again.
    }
  }

  ipcMain.handle('snapshot:last', () => {
    const items = ctx.readWorkspaceSnapshots();
    if (items.length > 0) {
      const selected = items.find((item) => item.id === ctx.activeSnapshotId) || items[items.length - 1];
      const restored = ctx.activateWorkspaceSnapshot(selected.id);
      return restored || { problem: 'The saved API snapshot could not be restored. Open it again from Home.' };
    }
    if (ctx.workspaceSnapshotsFile && fs.existsSync(ctx.workspaceSnapshotsFile)) {
      try {
        const savedRows = storage.readJson(ctx.workspaceSnapshotsFile);
        if (Array.isArray(savedRows) && savedRows.length > 0) {
          return { problem: 'The saved API snapshot is invalid. Open it again from Home.' };
        }
      } catch {
        return { problem: 'The saved API snapshot is damaged. Open it again from Home.' };
      }
    }
    if (!ctx.lastSnapshotFile || !fs.existsSync(ctx.lastSnapshotFile)) return null;
    try {
      const saved = storage.readJson(ctx.lastSnapshotFile);
      if (!saved || typeof saved.name !== 'string' || typeof saved.text !== 'string') {
        return { problem: 'The saved API snapshot is invalid. Open it again from Home.' };
      }
      const parsed = withKnownEnvironments(safeParse(saved.text));
      if (!parsed || parsed.format !== 'api-explorer-snapshot') {
        return { problem: 'The saved API snapshot is invalid. Open it again from Home.' };
      }
      const workspaceItem = ctx.rememberWorkspaceSnapshot(saved.name, saved.text);
      ctx.openSnapshot = parsed;
      ctx.activeSnapshotId = workspaceItem?.id || '';
      return { id: ctx.activeSnapshotId, name: saved.name, text: JSON.stringify(parsed) };
    } catch {
      return { problem: 'The saved API snapshot is damaged. Open it again from Home.' };
    }
  });

  ipcMain.handle('snapshot:list', () => ({
    activeId: ctx.activeSnapshotId,
    snapshots: ctx.readWorkspaceSnapshots().map(ctx.workspaceSnapshotSummary),
  }));

  ipcMain.handle('snapshot:select', (_event, input) => {
    const id = input && typeof input.id === 'string' ? input.id : '';
    const selected = ctx.activateWorkspaceSnapshot(id);
    return selected ? { ok: true, snapshot: selected } : { ok: false, problems: ['That snapshot is no longer available.'] };
  });

  // A source (a scan or an opened file) can be given a name of the person's own; scanning the same projects again keeps it.
  ipcMain.handle('snapshot:rename', (_event, input) =>
    ctx.renameWorkspaceSnapshot(input && typeof input.id === 'string' ? input.id : '', input ? input.name : ''));

  ipcMain.handle('snapshot:remove', (_event, input) =>
    ctx.removeWorkspaceSnapshot(input && typeof input.id === 'string' ? input.id : ctx.activeSnapshotId));

  ipcMain.handle('snapshot:compare', (_event, input) => {
    const rows = ctx.readWorkspaceSnapshots();
    const source = rows.find((item) => item.id === (input && input.sourceId));
    const destination = rows.find((item) => item.id === (input && input.destinationId));
    if (!source || !destination) return { ok: false, problems: ['Choose an available source and destination snapshot.'] };
    if (source.id === destination.id) return { ok: false, problems: ['Source and destination must be different snapshots.'] };
    const sourceSnapshot = parseSnapshot(source.text).snapshot;
    const destinationSnapshot = parseSnapshot(destination.text).snapshot;
    if (!sourceSnapshot || !destinationSnapshot) return { ok: false, problems: ['One of the snapshots is no longer valid.'] };
    return {
      ok: true,
      source: ctx.workspaceSnapshotSummary(source),
      destination: ctx.workspaceSnapshotSummary(destination),
      results: snapshotMerge.compare(sourceSnapshot, destinationSnapshot).map(({ operation, destinationOperation, ...row }) => ({
        ...row,
        operation: { ...operation },
        destinationOperation: destinationOperation ? { ...destinationOperation } : null,
      })),
    };
  });

  ipcMain.handle('snapshot:merge', (_event, input) => {
    const rows = ctx.readWorkspaceSnapshots();
    const source = rows.find((item) => item.id === (input && input.sourceId));
    const destination = rows.find((item) => item.id === (input && input.destinationId));
    if (!source || !destination || source.id === destination.id) {
      return { ok: false, problems: ['Choose two different available snapshots.'] };
    }
    try {
      const sourceSnapshot = parseSnapshot(source.text).snapshot;
      const destinationSnapshot = parseSnapshot(destination.text).snapshot;
      if (!sourceSnapshot || !destinationSnapshot) throw new AppError('E_SNAPSHOT_INVALID', { message: 'One of the snapshots is no longer valid.' });
      const before = JSON.stringify(destinationSnapshot);
      const result = snapshotMerge.merge(sourceSnapshot, destinationSnapshot, input && input.actions);
      const text = JSON.stringify(result.snapshot);
      if (text === before) {
        return {
          ok: true,
          snapshot: ctx.workspaceSnapshotSummary(destination),
          additions: result.additions,
          updates: result.updates,
          skipped: result.skipped,
          changed: false,
        };
      }
      const destinationRow = rows.find((item) => item.id === destination.id);
      destinationRow.text = text;
      destinationRow.updatedAt = new Date().toISOString();
      ctx.saveWorkspaceSnapshots(rows);
      if (ctx.activeSnapshotId === destination.id) ctx.activateWorkspaceSnapshot(destination.id);
      return {
        ok: true,
        snapshot: ctx.workspaceSnapshotSummary(destinationRow),
        additions: result.additions,
        updates: result.updates,
        skipped: result.skipped,
        changed: true,
      };
    } catch (error) {
      return { ok: false, problems: [error instanceof Error ? error.message : 'The snapshots could not be merged.'] };
    }
  });

  function safeParse(text) {
    try {
      const data = JSON.parse(text);
      return data && typeof data === 'object' ? data : null;
    } catch {
      return null;
    }
  }
  Object.assign(ctx, { safeParse, withKnownEnvironments, rememberEnvironments, saveLastSnapshot, forgetKnownEnvironment });
};
