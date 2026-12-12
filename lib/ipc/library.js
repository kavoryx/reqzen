// Split from main.js (step S03). IPC handlers and helpers for this area. Shared state and cross-area helpers live on `ctx`.

module.exports = function register(ctx) {
  const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session } = require('electron');
  const fs = require('fs');
  const payloads = require('../payloads');
  const library = require('../library');


  // Default request payloads per API. An empty text removes the saved default.
  ipcMain.handle('payloads:list', () => ({ payloads: ctx.savedPayloads() }));

  ipcMain.handle('payloads:save', (_event, input) => {
    if (!ctx.payloadsFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const id = input && typeof input.operationId === 'string' ? input.operationId.slice(0, 200) : '';
    if (id === '') return { ok: false, problems: ['Choose an API first.'] };
    const text = input && typeof input.text === 'string' ? input.text : '';
    const next = { ...ctx.savedPayloads() };
    if (text.trim() === '') {
      delete next[id];
    } else {
      const { problems } = payloads.validate(text);
      if (problems.length > 0) return { ok: false, problems };
      next[id] = text;
    }
    payloads.save(ctx.payloadsFile, next);
    return { ok: true, payloads: next };
  });

  // Favourites and collections of APIs. Files are exported and imported through the system dialogs.
  ipcMain.handle('library:get', () => ({ library: ctx.savedLibrary() }));

  ipcMain.handle('library:save', (_event, input) => {
    if (!ctx.libraryFile) return { ok: false, problems: ['The app is not ready yet.'] };
    return { ok: true, library: library.save(ctx.libraryFile, input && input.library) };
  });

  ipcMain.handle('library:export', async (_event, input) => {
    const kind = input && input.kind === 'postman' ? 'postman' : 'app';
    const collection = ctx.savedLibrary().collections.find((c) => c.id === (input && input.collectionId));
    if (!collection) return { ok: false, problems: ['Choose a collection to export.'] };
    const suffix = kind === 'postman' ? '.postman_collection.json' : '.json';
    const picked = await dialog.showSaveDialog({ defaultPath: library.fileNameFor(collection.name, suffix), filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (picked.canceled || !picked.filePath) return { ok: false, problems: ['Export cancelled.'], cancelled: true };
    const content = kind === 'postman' ? library.exportPostman(collection) : library.exportApp(collection);
    fs.writeFileSync(picked.filePath, JSON.stringify(content, null, 2), { mode: 0o600 });
    return { ok: true, path: picked.filePath };
  });

  ipcMain.handle('library:import', async () => {
    if (!ctx.libraryFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const picked = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (picked.canceled || picked.filePaths.length === 0) return { ok: false, problems: ['Import cancelled.'], cancelled: true };
    let content;
    try {
      const stat = fs.statSync(picked.filePaths[0]);
      if (stat.size > 2 * 1024 * 1024) return { ok: false, problems: ['The file is larger than 2 MB.'] };
      content = fs.readFileSync(picked.filePaths[0], 'utf8');
    } catch {
      return { ok: false, problems: ['The file could not be read.'] };
    }
    const result = library.importApp(content);
    if (!result.ok) return result;
    const current = ctx.savedLibrary();
    if (current.collections.length >= library.MAX_COLLECTIONS) {
      return { ok: false, problems: [`You can keep up to ${library.MAX_COLLECTIONS} collections.`] };
    }
    const next = library.save(ctx.libraryFile, { ...current, collections: [...current.collections, result.collection] });
    return { ok: true, library: next };
  });};
