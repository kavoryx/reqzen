// Capture rules and dynamic values (step S58). Rules, captured values and the preview all live in the main process,
// so a secret captured value never reaches the window.
module.exports = function register(ctx) {
  const { ipcMain } = require('electron');
  const storage = require('../storage');
  const capture = require('../run/capture');
  const { substituteRun } = require('../run/substitute');

  const rules = () => capture.loadRules(ctx.captureRulesFile, storage);
  ctx.runVariableOptions = (environmentId) => ({
    captures: ctx.captures, environmentId: environmentId || '', seed: process.env.REQZEN_SEED, env: process.env,
  });

  ipcMain.handle('captures:listRules', () => ({ rules: rules() }));

  ipcMain.handle('captures:saveRule', (_event, input) => {
    const existing = rules();
    const selfId = typeof input?.id === 'string' && existing.some((rule) => rule.id === input.id) ? input.id : null;
    const result = capture.validateRule(input, existing, selfId);
    if (result.problems.length) return { ok: false, problems: result.problems };
    const next = selfId ? existing.map((rule) => rule.id === selfId ? result.value : rule) : [...existing, result.value];
    capture.saveRules(ctx.captureRulesFile, storage, next);
    return { ok: true, rule: result.value };
  });

  ipcMain.handle('captures:deleteRule', (_event, id) => {
    capture.saveRules(ctx.captureRulesFile, storage, rules().filter((rule) => rule.id !== id));
    return { ok: true };
  });

  ipcMain.handle('captures:values', (_event, input) => ({ values: ctx.captures.list(typeof input?.environmentId === 'string' ? input.environmentId : '') }));

  ipcMain.handle('captures:clear', () => { ctx.captures.clearAll(); return { ok: true }; });

  // What the request will contain after dynamic and captured values are filled in. Secret values are shown as dots.
  ipcMain.handle('captures:preview', (_event, input) => {
    const result = substituteRun(
      { url: input?.url || '', headers: input?.headers || {}, body: input?.body },
      { ...ctx.runVariableOptions(typeof input?.environmentId === 'string' ? input.environmentId : ''), mask: true },
    );
    return { ok: result.problems.length === 0, problems: result.problems, items: result.items, url: result.run.url };
  });

  // The environment's cookies: names, places and flags only, never values.
  ipcMain.handle('cookies:list', (_event, environmentId) => ({ cookies: ctx.cookieJar ? ctx.cookieJar.list(environmentId) : [] }));
  ipcMain.handle('cookies:clear', (_event, environmentId) => ({ ok: true, cleared: ctx.cookieJar ? ctx.cookieJar.clear(environmentId) : 0 }));
};
