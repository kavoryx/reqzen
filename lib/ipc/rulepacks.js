// Rule-pack IPC (step S47, doc 09, SEC-N16). Thin: the rules are in lib/rulePacks/*. Behind the `rulepacks` flag. A pack is data. Looking at
// one (inspect) installs nothing; installing needs `confirmed: true`, and a pack that is unsigned or signed with an untrusted key also needs
// `acceptUnverified: true`. The network is used only by the two registry channels, only when the user asks, and only for https (or this computer).
const fs = require('node:fs');
const { createPackStore } = require('../rulePacks/install');
const registry = require('../rulePacks/registry');
const { runScan } = require('../scanRunner');

const OFF = { ok: false, problems: ['Rule packs are turned off.'] };

module.exports = function register(ctx) {
  const { ipcMain } = require('electron');
  const enabled = () => !ctx.flags || ctx.flags.isEnabled('rulepacks');
  let store = null;
  const get = () => (store = store || createPackStore({ dir: ctx.rulePacksDir, scan: ctx.rulePackScan || runScan }));
  // The scan-rules screen asks for these, so an installed pack appears next to the built-in presets.
  ctx.rulePackPresets = () => (enabled() && ctx.rulePacksDir ? get().presets() : { http: [], graphql: [] });
  const guard = (fn) => async (_event, input) => { if (!enabled()) return OFF; if (!ctx.rulePacksDir) return { ok: false, problems: ['The app is not ready yet.'] }; try { return await fn(input || {}); } catch (e) { return { ok: false, problems: [e && e.message ? String(e.message).slice(0, 200) : 'That did not work.'] }; } };
  const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

  ipcMain.handle('rulepacks:status', () => ({ enabled: enabled() }));
  ipcMain.handle('rulepacks:list', guard(() => ({ ok: true, packs: get().list(), trustedKeys: get().trustedKeys() })));
  ipcMain.handle('rulepacks:inspect', guard((input) => get().inspect(str(input.text, 700 * 1024))));
  ipcMain.handle('rulepacks:install', guard((input) => get().install(str(input.text, 700 * 1024), { confirmed: input.confirmed === true, acceptUnverified: input.acceptUnverified === true })));
  ipcMain.handle('rulepacks:uninstall', guard((input) => (get().uninstall(str(input.id, 64)) ? { ok: true } : { ok: false, problems: ['That pack is not installed.'] })));
  ipcMain.handle('rulepacks:test', guard((input) => get().runTests(str(input.id, 64))));
  ipcMain.handle('rulepacks:testFolder', guard((input) => {
    const folder = str(input.folder, 1000);
    let stat = null;
    try { stat = fs.statSync(folder); } catch { /* reported below */ }
    if (!stat || !stat.isDirectory()) return { ok: false, problems: ['Choose a folder that exists.'] };
    return get().testOnFolder(str(input.id, 64), folder, Number.isInteger(input.ruleSet) ? input.ruleSet : 0);
  }));
  ipcMain.handle('rulepacks:trust', guard((input) => get().trust(str(input.fingerprint, 60), str(input.label, 80))));
  ipcMain.handle('rulepacks:untrust', guard((input) => get().untrust(str(input.fingerprint, 60))));
  ipcMain.handle('rulepacks:registryIndex', guard(async (input) => {
    const got = await registry.fetchText(str(input.url, 1000), { fetchFn: ctx.rulePackFetch || undefined });
    if (!got.ok) return got;
    const parsed = registry.parseIndex(got.text, str(input.url, 1000));
    return parsed.ok ? { ok: true, packs: parsed.packs, skipped: parsed.skipped } : { ok: false, problems: parsed.problems };
  }));
  ipcMain.handle('rulepacks:registryFetch', guard(async (input) => registry.fetchPack(str(input.url, 1000), str(input.sha256, 64), { fetchFn: ctx.rulePackFetch || undefined })));
};
