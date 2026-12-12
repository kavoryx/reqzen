// Profiles (step S74): list, create, rename, mark sensitive, remove and switch. A switch restarts the app so that every
// store, cache and cookie jar is opened from the other profile's folder; it is refused while work is running.
const store = require('../profiles/store');
const policy = require('../profiles/policy');

module.exports = function register(ctx) {
  const { app, ipcMain } = require('electron');
  const base = () => ctx.profileBase;
  const view = () => {
    const registry = store.load(base());
    return { ok: true, active: ctx.profile.id, activeName: ctx.profile.name, sensitive: ctx.profile.sensitive === true, profiles: registry.profiles, max: store.MAX_PROFILES, work: ctx.activity ? ctx.activity.snapshot() : {} };
  };
  const guard = (fn) => {
    if (!base() || !ctx.profile) return { ok: false, problem: 'The app is not ready yet.' };
    try { return fn(); } catch (error) {
      if (error && error.code && String(error.code).startsWith('E_PROFILE')) return { ok: false, problem: error.message, code: error.code };
      return { ok: false, problem: error && error.message ? error.message : 'The profile could not be changed.' };
    }
  };

  ipcMain.handle('profile:list', () => guard(view));
  ipcMain.handle('profile:create', (_event, input) => guard(() => { store.create(base(), input); return view(); }));
  ipcMain.handle('profile:rename', (_event, input) => guard(() => { store.rename(base(), input.id, input.name); if (input.id === ctx.profile.id) ctx.profile = { ...ctx.profile, name: store.cleanName(input.name) }; return view(); }));
  ipcMain.handle('profile:setSensitive', (_event, input) => guard(() => {
    const updated = store.setSensitive(base(), input.id, input.sensitive === true);
    // The change applies at once to the profile in use, so a hosted provider stops being used without a restart.
    if (input.id === ctx.profile.id) ctx.profile = { ...ctx.profile, sensitive: updated.sensitive };
    return view();
  }));
  ipcMain.handle('profile:remove', (_event, input) => guard(() => { store.remove(base(), input.id); return view(); }));
  ipcMain.handle('profile:switch', (_event, input) => guard(() => {
    if (input.id === ctx.profile.id) return { ...view(), restarting: false };
    const blocked = policy.switchBlockedMessage(ctx.activity ? ctx.activity.snapshot() : {});
    if (blocked) return { ok: false, problem: blocked, code: 'E_PROFILE_BUSY' };
    store.setActive(base(), input.id);
    // Tests keep the same process so they can read the result; a real switch restarts to open the other profile's data.
    if (!app.isPackaged && process.env.REQZEN_NO_RELAUNCH === '1') return { ...view(), restarting: false, switchedTo: input.id };
    setTimeout(() => { try { app.relaunch(); } finally { app.exit(0); } }, 200);
    return { ...view(), restarting: true, switchedTo: input.id };
  }));
};
