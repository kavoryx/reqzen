// Split from main.js (step S03). IPC handlers and helpers for this area. Shared state and cross-area helpers live on `ctx`.

module.exports = function register(ctx) {
  const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session } = require('electron');
  const confirmations = require('../confirmations');


  // Confirmation before sending, per environment and method (set in Environments).
  const savedConfirmations = () => (ctx.confirmationsFile ? confirmations.load(ctx.confirmationsFile) : {});
  const confirmationRows = () => ctx.currentView().environments.map((e) => ({
    environmentId: e.environmentId, name: e.name, production: e.production === true, enabled: e.enabled !== false,
    methods: confirmations.effective(savedConfirmations(), e),
  }));

  ipcMain.handle('confirmations:list', () => ({ environments: ctx.confirmationsFile ? confirmationRows() : [] }));

  ipcMain.handle('confirmations:save', (_event, input) => {
    if (!ctx.confirmationsFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const envId = input && typeof input.environmentId === 'string' ? input.environmentId : '';
    const env = ctx.currentView().environments.find((e) => e.environmentId === envId);
    if (!env) return { ok: false, problems: ['That environment is not available.'] };
    const map = savedConfirmations();
    const supplied = input && input.methods && typeof input.methods === 'object' ? input.methods : {};
    const patch = Object.fromEntries(Object.entries(supplied).filter(([method, value]) =>
      confirmations.METHODS.includes(method) && typeof value === 'boolean'));
    const { problems, value } = confirmations.validate({ ...confirmations.effective(map, env), ...patch });
    if (problems.length > 0) return { ok: false, problems };
    confirmations.save(ctx.confirmationsFile, { ...map, [envId]: { ...confirmations.effective(map, env), ...value } });
    return { ok: true, environments: confirmationRows() };
  });

  // Asked by the page before it shows the typed-name box. The main process checks again when the request is sent.
  ipcMain.handle('confirmations:required', (_event, input) => {
    const env = ctx.currentView().environments.find((e) => e.name === (input && input.environmentName));
    const method = require('../protocols').handlerFor(input && input.operation).confirmationMethod(input && input.operation, input && input.method, input && input.body);
    return { required: env ? confirmations.requiredFor(savedConfirmations(), env, method) : true };
  });
  Object.assign(ctx, { savedConfirmations });
};
