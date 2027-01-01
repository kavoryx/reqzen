// Electron main process. It owns the file dialog, file reading, and the only network calls the app makes:
// one checked request at a time, to approved environment or token endpoint origins (see lib/runPolicy.js).
const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session, shell, safeStorage } = require('electron');
const path = require('path');
const aiRedaction = require('./lib/aiRedaction');
const gitClone = require('./lib/gitClone');
const requestHistory = require('./lib/requestHistory');

// Keep the data folder that earlier versions used, so saved environments and the last snapshot survive the rename.
app.setPath('userData', require('path').join(app.getPath('appData'), 'API Explorer'));
// Test runs (never a packaged app) may point the data folder at a temporary profile so they cannot touch real data.
if (!app.isPackaged && process.env.REQZEN_USER_DATA) app.setPath('userData', path.resolve(process.env.REQZEN_USER_DATA));

// Everything the areas share (settings file paths, the open snapshot, helpers) lives on one object.
const ctx = {};
// Profiles (step S74): the list of profiles sits in the data folder above, and the profile in use decides which folder
// holds everything else. This is set before any store is opened, so a profile's data cannot reach another profile.
{
  const profiles = require('./lib/profiles/store');
  const base = app.getPath('userData');
  const registry = profiles.load(base);
  const active = registry.profiles.find((p) => p.id === registry.active) || registry.profiles[0];
  ctx.profileBase = base;
  ctx.profile = active;
  app.setPath('userData', profiles.rootFor(base, active.id));
  ctx.activity = require('./lib/profiles/activity').createActivity();
  require('./lib/largeResponse').setScope(active.id);
}
require('./lib/window')(ctx);
require('./lib/ipc')(ctx);

// The Dock icon follows the macOS icon grid (build/icon-mac.png: art inset with a soft shadow, so Reqzen sits at the
// same size as other apps). It is set as early as possible so a development run does not show Electron's default icon
// while it starts. Background test runs (REQZEN_E2E_HIDDEN, never a packaged app) hide the Dock icon completely.
const DOCK_ICON = path.join(__dirname, 'build', 'icon-mac.png');
const hideDockForTests = !app.isPackaged && process.env.REQZEN_E2E_HIDDEN === '1';
if (process.platform === 'darwin' && app.dock && !hideDockForTests) {
  try { app.dock.setIcon(DOCK_ICON); } catch { /* the icon is set again once the app is ready */ }
}

// Opening a folder from the operating system (step S54): "Open with Reqzen" on macOS, a path on the command line or the
// jump list on Windows. The folder is only offered to the page, which asks before it scans anything.
const openTarget = require('./lib/openTarget');
ctx.offerFolder = (folder) => {
  if (!folder) return;
  ctx.pendingFolder = openTarget.describeFolder(folder);
  if (ctx.integration) ctx.integration.recents.add(folder);
  const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed());
  if (win && !win.webContents.isLoading()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    win.webContents.send('folder:open-requested', ctx.pendingFolder);
  }
};
// One running copy per profile: a second launch hands its folder to the first and quits.
if (typeof app.requestSingleInstanceLock === 'function' && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => ctx.offerFolder(openTarget.folderFromArgs(openTarget.userArgs(argv), { exclude: [__dirname] })));
}
app.on('open-file', (event, target) => {
  event.preventDefault();
  ctx.offerFolder(openTarget.folderFromArgs([target], { exclude: [__dirname] }));
});
ctx.pendingFolder = null;
{
  const first = openTarget.folderFromArgs(openTarget.userArgs(process.argv), { exclude: [__dirname] });
  if (first) ctx.pendingFolder = openTarget.describeFolder(first);
}

app.whenReady().then(() => {
  if (process.platform === 'darwin' && app.dock) {
    if (hideDockForTests) app.dock.hide();
    else app.dock.setIcon(DOCK_ICON);
  }
  ctx.libraryFile = path.join(app.getPath('userData'), 'library.json');
  ctx.customFile = path.join(app.getPath('userData'), 'custom-requests.json');
  ctx.preferencesFile = path.join(app.getPath('userData'), 'preferences.json');
  ctx.historyFile = path.join(app.getPath('userData'), 'request-history', 'history-v1.json');
  ctx.recentHiddenFile = path.join(app.getPath('userData'), 'request-history', 'recent-hidden.json');
  try {
    ctx.historyStore = requestHistory.createStore(ctx.historyFile, ctx.savedPreferences().requestHistory, aiRedaction.redact);
  } catch (error) {
    console.error('Could not open request history:', error);
    ctx.historyStoreError = 'Request history could not be opened. Check the application logs and repair or back up the history file.';
  }
  // Recent APIs and Favorites start fresh once, when they begin to use the shared API id (the old favourites are backed up first).
  try {
    require('./lib/apiIdMigration').migrate({ libraryFile: ctx.libraryFile, recentHiddenFile: ctx.recentHiddenFile, historyStore: ctx.historyStore, markerFile: path.join(app.getPath('userData'), 'api-id-migration.json') });
  } catch (error) {
    console.error('Could not reset Recent APIs and Favorites for the new API id:', error);
  }
  ctx.responseMappingsFile = path.join(app.getPath('userData'), 'request-history', 'response-mappings.json');
  ctx.tokenSourcesFile = path.join(app.getPath('userData'), 'token-sources.json');
  ctx.confirmationsFile = path.join(app.getPath('userData'), 'confirmations.json');
  ctx.githubCacheDir = path.join(app.getPath('userData'), 'github-scans');
  ctx.githubClonesDir = path.join(app.getPath('userData'), 'github-clones');
  // Copies left from a scan that was stopped are removed. Kept copies are not touched.
  gitClone.resetDir(path.join(ctx.githubClonesDir, 'tmp'));
  ctx.scanRulesFile = path.join(app.getPath('userData'), 'scan-rules.json');
  ctx.graphqlRulesFile = path.join(app.getPath('userData'), 'graphql-rules.json');
  ctx.scanRulesSelectionFile = path.join(app.getPath('userData'), 'scan-rules-selection.json');
  ctx.consentFile = path.join(app.getPath('userData'), 'consent.json');
  ctx.graphqlSchemasFile = path.join(app.getPath('userData'), 'graphql-schemas.json');
  ctx.docsFile = path.join(app.getPath('userData'), 'api-docs.json');
  ctx.docSettingsFile = path.join(app.getPath('userData'), 'doc-agent-settings.json');
  ctx.aiUsageFile = path.join(app.getPath('userData'), 'ai-usage.json');
  ctx.chatTranscriptsDir = path.join(app.getPath('userData'), 'chat-transcripts');
  ctx.chatFlowsFile = path.join(app.getPath('userData'), 'chat-flows.json');
  ctx.readinessEditsFile = path.join(app.getPath('userData'), 'readiness-edits.json');
  ctx.sessionFile = path.join(app.getPath('userData'), 'session.json');
  ctx.rulePacksDir = path.join(app.getPath('userData'), 'rule-packs');
  ctx.mcpProfilesFile = path.join(app.getPath('userData'), 'mcp-profiles.json');
  ctx.mcpAuditFile = path.join(app.getPath('userData'), 'mcp-audit.jsonl');
  ctx.activationFile = path.join(app.getPath('userData'), 'activation-counters.json');
  ctx.payloadsFile = path.join(app.getPath('userData'), 'payloads.json');
  ctx.variablesFile = path.join(app.getPath('userData'), 'variables.json');
  ctx.envFile = path.join(app.getPath('userData'), 'environments.json');
  ctx.environmentOrderFile = path.join(app.getPath('userData'), 'environment-order.json');
  ctx.overridesFile = path.join(app.getPath('userData'), 'environment-overrides.json');
  ctx.hiddenFile = path.join(app.getPath('userData'), 'environment-hidden.json');
  ctx.lastSnapshotFile = path.join(app.getPath('userData'), 'snapshot', 'last-snapshot.json');
  ctx.workspaceSnapshotsFile = path.join(app.getPath('userData'), 'snapshot', 'workspace-snapshots.json');
  ctx.envCacheFile = path.join(app.getPath('userData'), 'snapshot', 'environments.json');
  // Secrets (S15): encrypted with the operating system when possible; otherwise kept in memory for this session only.
  ctx.secrets = require('./lib/secretsStore').createSecretsStore({
    file: path.join(app.getPath('userData'), 'secrets.json'),
    safeStorage,
    onUnavailable: () => { ctx.secretsWarning = 'Secure storage is not available, so credentials are kept in memory and will be asked for again next time.'; },
  });
  ctx.captureRulesFile = path.join(app.getPath('userData'), 'capture-rules.json');
  ctx.captures = require('./lib/run/capture').createCaptureStore({
    file: path.join(app.getPath('userData'), 'captured-values.json'), storage: require('./lib/storage'), secrets: ctx.secrets,
  });
  ctx.cookieJar = require('./lib/run/cookies').createCookieJar();
  ctx.oauth = require('./lib/auth/oauth/session').createOAuthSessions({
    secrets: ctx.secrets,
    send: (request) => require('./lib/httpRun').send(request),
    openExternal: (url) => require('./lib/auth/oauth/browser').createBrowserOpener({ shell, dialog, getParent: () => BrowserWindow.getFocusedWindow() })(url),
  });
  ctx.certStore = require('./lib/network/certStore').createCertStore({ file: path.join(app.getPath('userData'), 'certificates.json'), secrets: ctx.secrets });
  ctx.network = require('./lib/network/resolver').createNetworkResolver({
    certStore: ctx.certStore,
    resolveSystemProxy: (url) => session.defaultSession.resolveProxy(url),
  });
  ctx.secretsMigration = require('./lib/migrations/0002-secrets').migrateTokenTypes({ file: ctx.tokenSourcesFile, secrets: ctx.secrets });
  // Diagnostics and flags (S56). The log is local and redacted; nothing is sent anywhere.
  ctx.logger = require('./lib/diagnostics/logger').createLogger({ dir: path.join(app.getPath('userData'), 'logs'), secrets: () => [] });
  // Development builds can switch flags for a run with REQZEN_FLAGS="mcp=on,chat=off" (the end-to-end tests use it). A packaged app ignores it.
  const flagOverrides = {};
  if (!app.isPackaged && process.env.REQZEN_FLAGS) {
    for (const part of String(process.env.REQZEN_FLAGS).split(',')) { const [id, value] = part.split('=').map((x) => x.trim()); if (id && (value === 'on' || value === 'off')) flagOverrides[id] = value === 'on'; }
  }
  ctx.flags = require('./lib/flags').createFlags({ build: app.isPackaged ? 'release' : 'dev', overrides: flagOverrides });
  ctx.logger.info('app-start', { version: app.getVersion && app.getVersion(), platform: process.platform, secrets: ctx.secretsMigration && ctx.secretsMigration.status });
  ctx.savedVariables();
  ctx.savedTokenTypes();
  ctx.savedDocSettings();
  require('./lib/externalLinks').installGuards({ app, session, shell, dialog, BrowserWindow, root: __dirname });
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [ctx.CONTENT_POLICY] },
    });
  });
  ctx.createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) ctx.createWindow();
  });
});

app.on('will-quit', () => { require('./lib/largeResponse').clearAll(); if (ctx.captures) ctx.captures.clearRun(); if (ctx.cookieJar) ctx.cookieJar.clearAll(); });

app.on('window-all-closed', () => {
  app.quit();
});