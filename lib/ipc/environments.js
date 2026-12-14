// Split from main.js (step S03). IPC handlers and helpers for this area. Shared state and cross-area helpers live on `ctx`.

module.exports = function register(ctx) {
  const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session } = require('electron');
  const aiRedaction = require('../aiRedaction');
  const environments = require('../environments');
  const variables = require('../variables');


  ipcMain.handle('env:list', () => ({
    yours: ctx.yourEnvironments(),
    overrides: ctx.overrides(),
    hidden: ctx.hiddenIds(),
    order: ctx.environmentOrderFile ? environments.loadOrder(ctx.environmentOrderFile) : [],
  }));

  ipcMain.handle('env:orderGet', () => ({
    ids: ctx.environmentOrderFile ? environments.loadOrder(ctx.environmentOrderFile) : [],
  }));

  ipcMain.handle('env:orderSave', (_event, input) => {
    if (!ctx.environmentOrderFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const ids = Array.isArray(input && input.ids) ? input.ids : [];
    const known = ctx.currentView().environments.map((environment) => environment.environmentId);
    try {
      if (ids.length !== known.length || new Set(ids).size !== ids.length || ids.some((id) => !known.includes(id))) {
        return { ok: false, problems: ['The environment list changed. Refresh it and try again.'] };
      }
      return { ok: true, ids: environments.saveOrder(ctx.environmentOrderFile, ids) };
    } catch (error) {
      return { ok: false, problems: [error instanceof Error ? error.message : 'The environment order could not be saved.'] };
    }
  });

  // Removes a built-in environment for good on this computer. Runs can no longer use it, and it is not offered again.
  ipcMain.handle('env:hide', (_event, id) => {
    if (!ctx.hiddenFile || typeof id !== 'string') return { ok: false, problems: ['Choose an environment to remove.'] };
    if (!ctx.openSnapshot || !(ctx.openSnapshot.environments || []).some((e) => e.environmentId === id)) {
      return { ok: false, problems: ['That built-in environment is not in the open snapshot.'] };
    }
    const next = [...new Set([...ctx.hiddenIds(), id])];
    ctx.saveHiddenIds(next);
    // Gone from the remembered copy too, so a scan does not bring it back.
    ctx.forgetKnownEnvironment(id);
    return { ok: true, hidden: next };
  });


  // Changes the default address of one built-in environment on this computer only. The name and flags stay as the snapshot has them.
  ipcMain.handle('env:overrideSave', (_event, input) => {
    if (!ctx.overridesFile || !ctx.openSnapshot) return { ok: false, problems: ['Open a snapshot first.'] };
    const id = input && typeof input.environmentId === 'string' ? input.environmentId : '';
    const builtIn = (ctx.openSnapshot.environments || []).find((e) => e.environmentId === id);
    if (!builtIn) return { ok: false, problems: ['That built-in environment is not in the open snapshot.'] };
    const { problems, value } = environments.validate({ name: builtIn.name, baseUrl: input.baseUrl }, [], id);
    if (problems.length > 0) return { ok: false, problems };
    const next = { ...ctx.overrides(), [id]: { baseUrl: value.baseUrl } };
    environments.saveOverrides(ctx.overridesFile, next);
    return { ok: true, overrides: next };
  });

  // Removes the address override so the built-in environment uses the snapshot's default host again.
  ipcMain.handle('env:overrideReset', (_event, id) => {
    if (!ctx.overridesFile || typeof id !== 'string') return { ok: false, problems: ['Choose an environment to reset.'] };
    const next = { ...ctx.overrides() };
    delete next[id];
    environments.saveOverrides(ctx.overridesFile, next);
    return { ok: true, overrides: next };
  });

  ipcMain.handle('env:save', (_event, input) => {
    if (!ctx.envFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const list = ctx.yourEnvironments();
    const selfId = input && typeof input.id === 'string' ? input.id : null;
    if (selfId && !list.some((e) => e.id === selfId)) {
      return { ok: false, problems: ['That environment no longer exists.'] };
    }
    if (!selfId && list.length >= environments.MAX_USER_ENVIRONMENTS) {
      return { ok: false, problems: [`You can keep up to ${environments.MAX_USER_ENVIRONMENTS} environments.`] };
    }
    const taken = [
      ...((ctx.openSnapshot && ctx.openSnapshot.environments) || []).map((e) => ({ id: e.environmentId, name: e.name })),
      ...list.map((e) => ({ id: e.id, name: e.name })),
    ];
    const { problems, value } = environments.validate(input, taken, selfId);
    if (problems.length > 0) return { ok: false, problems };
    const next = selfId
      ? list.map((e) => (e.id === selfId ? { ...e, ...value } : e))
      : [...list, { id: environments.newId(), ...value }];
    environments.save(ctx.envFile, next);
    return { ok: true, yours: next };
  });

  ipcMain.handle('env:delete', (_event, id) => {
    if (!ctx.envFile || typeof id !== 'string') return { ok: false, problems: ['Choose an environment to delete.'] };
    const next = ctx.yourEnvironments().filter((e) => e.id !== id);
    environments.save(ctx.envFile, next);
    return { ok: true, yours: next };
  });

  // Variables that any API can use. The page sends names and values; the main process checks them before saving.
  ipcMain.handle('variables:list', () => ({ variables: ctx.savedVariables() }));

  ipcMain.handle('variables:save', (_event, input) => {
    if (!ctx.variablesFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const list = ctx.savedVariables();
    const selfId = input && typeof input.id === 'string' ? input.id : null;
    if (selfId && !list.some((v) => v.id === selfId)) return { ok: false, problems: ['That variable no longer exists.'] };
    if (!selfId && list.length >= variables.MAX_VARIABLES) {
      return { ok: false, problems: [`You can keep up to ${variables.MAX_VARIABLES} variables.`] };
    }
    const { problems, value } = variables.validate(input, list, selfId, ctx.knownEnvironmentIds());
    if (problems.length > 0) return { ok: false, problems };
    aiRedaction.registerSensitiveValues(value);
    const next = selfId
      ? list.map((v) => (v.id === selfId ? { ...v, ...value } : v))
      : [...list, { id: variables.newId(), ...value }];
    variables.save(ctx.variablesFile, next);
    return { ok: true, variables: next };
  });

  ipcMain.handle('variables:delete', (_event, id) => {
    if (!ctx.variablesFile || typeof id !== 'string') return { ok: false, problems: ['Choose a variable to delete.'] };
    const next = ctx.savedVariables().filter((v) => v.id !== id);
    variables.save(ctx.variablesFile, next);
    return { ok: true, variables: next };
  });};
