// Registers every IPC area on the shared context, in the order the handlers were originally defined.
// Add a new area by creating lib/ipc/<name>.js (exporting `function register(ctx)`) and listing it here.
const AREAS = [
  'shared', 'window', 'snapshots', 'requests', 'history', 'ai', 'environments', 'library',
  'confirmations', 'scan', 'tokens', 'settings', 'network', 'storage', 'graphql', 'chat', 'sample', 'home', 'mcp', 'readiness', 'workspace', 'session', 'help', 'rulepacks', 'captures', 'scripts', 'runner', 'streams', 'profiles', 'update',
];

module.exports = function registerAll(ctx) {
  // Every channel registered below is validated against lib/ipc/schemas; a channel without a schema fails at start-up.
  require('./validate').installValidation(require('electron').ipcMain, require('./schemas'));
  const { BrowserWindow } = require('electron');
  require('../broadcast').installBroadcast(require('electron').ipcMain, () => { try { return BrowserWindow.getAllWindows(); } catch { return []; } });
  for (const name of AREAS) require(`./${name}`)(ctx);
};
module.exports.AREAS = AREAS;
