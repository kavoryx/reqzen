// Certificate authorities and client certificates for Settings › Network (S57). Values are checked by lib/network/certStore.js.

module.exports = function register(ctx) {
  const { ipcMain } = require('electron');
  const fail = (error) => ({ ok: false, problems: [error instanceof Error ? error.message : 'That did not work.'] });
  const ready = () => (ctx.certStore ? null : { ok: false, problems: ['The app is not ready yet.'] });

  ipcMain.handle('network:caList', () => ready() || { ok: true, authorities: ctx.certStore.listCas() });
  ipcMain.handle('network:caAdd', (_event, input) => {
    try { return ready() || { ok: true, ...ctx.certStore.addCa(input.name, input.pem), authorities: ctx.certStore.listCas() }; } catch (error) { return fail(error); }
  });
  ipcMain.handle('network:caRemove', (_event, input) => {
    try { return ready() || (ctx.certStore.removeCa(input.id), { ok: true, authorities: ctx.certStore.listCas() }); } catch (error) { return fail(error); }
  });
  ipcMain.handle('network:clientList', () => ready() || { ok: true, certificates: ctx.certStore.listClientCertificates() });
  ipcMain.handle('network:clientAdd', (_event, input) => {
    try {
      if (ready()) return ready();
      const added = ctx.certStore.addClientCertificate(input);
      return { ok: true, added, certificates: ctx.certStore.listClientCertificates() };
    } catch (error) { return fail(error); }
  });
  ipcMain.handle('network:clientRemove', (_event, input) => {
    try { return ready() || (ctx.certStore.removeClientCertificate(input.id), { ok: true, certificates: ctx.certStore.listClientCertificates() }); } catch (error) { return fail(error); }
  });
};
