// Help content for the help panel (step S73): guides and error explanations, read from files that ship with the app.
module.exports = function register(ctx) {
  const { ipcMain } = require('electron');
  const help = require('../help');
  ipcMain.handle('help:content', () => ({ ok: true, ...help.content() }));
};
