// Agent gateway IPC (step S43, doc 09). Thin: the rules are in lib/mcp/*. Every channel is behind the `mcp` feature flag, which is off in
// release builds. An approved action is sent through ctx.executeRun, the same guarded function a manual send uses. The listener binds
// to 127.0.0.1 and starts only when a session is opened; it stops when the last session closes or the app quits.
const path = require('node:path');
const { createProfileStore } = require('../mcp/profiles');
const { createAudit } = require('../mcp/audit');
const { createApprovalQueue } = require('../mcp/approvals');
const { createGateway } = require('../mcp/gateway');
const { createMcpServer, startLoopback } = require('../mcp/server');
const { buildSnippet } = require('../mcp/snippet');
const { toChatCatalog } = require('../chat/catalogAdapter');

const OFF = { ok: false, problems: ['Agent access is turned off.'] };

module.exports = function register(ctx) {
  const { app, ipcMain } = require('electron');
  const enabled = () => !ctx.flags || ctx.flags.isEnabled('mcp');
  const operations = () => {
    const view = ctx.currentView ? ctx.currentView() : null;
    return (view && Array.isArray(view.operations) ? view.operations : ctx.workspaceOperations ? ctx.workspaceOperations() : []) || [];
  };
  const schemas = () => {
    const out = {};
    for (const snap of (ctx.readWorkspaceSnapshots ? ctx.readWorkspaceSnapshots() : [])) for (const svc of (snap && snap.snapshot && snap.snapshot.services) || []) if (svc.graphqlSchema) out[svc.serviceId || svc.id] = svc.graphqlSchema;
    return out;
  };
  const environments = () => ((ctx.currentView && ctx.currentView().environments) || []).map((e) => ({ environmentId: e.environmentId, name: e.name, baseUrl: e.baseUrl, production: e.production === true, enabled: e.enabled !== false }));

  let parts = null;
  let listener = null;
  const secrets = new Map(); // sessionId -> secret, kept in memory only so the app can show the snippet again while the session is open
  const get = () => {
    if (parts) return parts;
    const profiles = createProfileStore({ file: () => ctx.mcpProfilesFile });
    const audit = createAudit({ file: () => ctx.mcpAuditFile });
    const approvals = createApprovalQueue({
      audit,
      getOperations: () => toChatCatalog(operations(), { schemas: schemas() }).operations,
      getRawOperation: (id) => operations().find((o) => o && o.operationId === id),
      runStep: (run) => ctx.executeRun(run),
    });
    const gateway = createGateway({ profiles, audit, approvals, getOperations: operations, getEnvironments: environments, chatCatalog: () => toChatCatalog(operations(), { schemas: schemas() }).operations });
    parts = { profiles, audit, approvals, gateway, server: createMcpServer({ gateway }) };
    return parts;
  };
  const stopListener = async () => { if (listener) { const l = listener; listener = null; try { await l.close(); } catch { /* already closed */ } } };
  const guarded = (fn) => async (_event, input) => {
    if (!enabled()) return OFF;
    try { return await fn(input || {}); } catch (error) { return { ok: false, problems: [error instanceof Error ? error.message : 'The request failed.'] }; }
  };
  const statusView = () => {
    const p = get();
    return { ok: true, enabled: true, listening: !!listener, url: listener ? listener.url : '', profiles: p.profiles.list(), sessions: p.gateway.listSessions(), pending: p.approvals.pendingCount(), audit: p.audit.verify() };
  };
  const scriptPath = () => path.join(app.getAppPath(), 'scripts', 'reqzen-mcp.js');

  ipcMain.handle('mcp:status', async () => (enabled() ? statusView() : { ok: true, enabled: false, listening: false, url: '', profiles: [], sessions: [], pending: 0, audit: { ok: true, entries: 0, warnings: [] } }));
  ipcMain.handle('mcp:profileSave', guarded((i) => { const r = get().profiles.save(i.profile); return r.ok ? { ok: true, profile: r.profile } : r; }));
  ipcMain.handle('mcp:profileRemove', guarded(async (i) => {
    const p = get();
    for (const s of p.gateway.listSessions()) if (s.profileId === i.profileId) { p.gateway.closeSession(s.sessionId); secrets.delete(s.sessionId); }
    if (p.gateway.listSessions().length === 0) await stopListener();
    return { ok: p.profiles.remove(i.profileId) };
  }));
  ipcMain.handle('mcp:sessionOpen', guarded(async (i) => {
    const p = get();
    const opened = p.gateway.openSession(i.profileId);
    if (!opened.ok) return opened;
    if (!listener) { try { listener = await startLoopback({ server: p.server }); } catch { p.gateway.closeSession(opened.sessionId); return { ok: false, problems: ['The local listener could not start.'] }; } }
    secrets.set(opened.sessionId, opened.secret);
    const snippet = buildSnippet({ url: listener.url, secret: opened.secret, scriptPath: scriptPath() });
    return { ok: true, sessionId: opened.sessionId, snippet: snippet.json, warning: snippet.warning, url: listener.url };
  }));
  ipcMain.handle('mcp:sessionClose', guarded(async (i) => {
    const p = get();
    const closed = p.gateway.closeSession(i.sessionId);
    secrets.delete(i.sessionId);
    if (p.gateway.listSessions().length === 0) await stopListener();
    return { ok: closed };
  }));
  ipcMain.handle('mcp:actions', guarded(() => ({ ok: true, actions: get().approvals.list({}).slice(0, 100) })));
  ipcMain.handle('mcp:actionApprove', guarded(async (i) => get().approvals.approve(i.actionId, { digest: i.digest, token: i.token || '', useAccessToken: i.useAccessToken === true, confirmEnvironment: i.confirmEnvironment || '' })));
  ipcMain.handle('mcp:actionReject', guarded((i) => get().approvals.reject(i.actionId)));
  ipcMain.handle('mcp:audit', guarded((i) => { const p = get(); return { ok: true, entries: p.audit.read(Number.isInteger(i.limit) ? i.limit : 200), verification: p.audit.verify() }; }));
  ipcMain.handle('mcp:auditExport', guarded(() => { const out = get().audit.export(); return { ok: true, text: out.text, verification: out.verification }; }));

  app.on('will-quit', () => { if (parts) parts.gateway.closeAll(); void stopListener(); });
};
