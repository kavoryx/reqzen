// Chat agent IPC (step S38, doc 07 section 10). Thin: every channel calls the session service in lib/chat/session.js, which holds the
// rules. All channels are behind the `chat` feature flag. A run is sent through ctx.executeRun, the same guarded function request:run uses.
const path = require('node:path');
const { createChatService } = require('../chat/session');
const { toChatCatalog } = require('../chat/catalogAdapter');
const transcript = require('../chat/transcript');

const OFF = { ok: false, problems: ['The chat agent is turned off.'] };

module.exports = function register(ctx) {
  const { ipcMain, BrowserWindow } = require('electron');
  let online = false;

  const enabled = () => !ctx.flags || ctx.flags.isEnabled('chat');
  const operations = () => {
    const view = ctx.currentView ? ctx.currentView() : null;
    return (view && Array.isArray(view.operations) ? view.operations : ctx.workspaceOperations ? ctx.workspaceOperations() : []) || [];
  };
  const schemas = () => {
    const out = {};
    for (const snap of (ctx.readWorkspaceSnapshots ? ctx.readWorkspaceSnapshots() : [])) for (const svc of (snap && snap.snapshot && snap.snapshot.services) || []) if (svc.graphqlSchema) out[svc.serviceId || svc.id] = svc.graphqlSchema;
    return out;
  };
  const dir = () => ctx.chatTranscriptsDir || '';

  const service = createChatService({
    getOperations: operations,
    getSchemas: schemas,
    getEnvironments: () => ((ctx.currentView && ctx.currentView().environments) || []).map((e) => ({ environmentId: e.environmentId, name: e.name, baseUrl: e.baseUrl, production: e.production === true, enabled: e.enabled !== false })),
    getActiveEnvironmentId: () => '',
    getChat: () => (online && ctx.docChat ? (s, u) => ctx.docChat().chat(s, u) : null),
    runStep: (run) => ctx.executeRun(run),
    transcriptDir: dir,
    flowsFile: () => ctx.chatFlowsFile,
    registerSecret: (value) => { try { require('../aiRedaction').registerSecret(value, 1); } catch { /* redaction is best effort here */ } },
    settings: () => ({}),
    emit: (sessionId, view) => { for (const window of BrowserWindow.getAllWindows()) { try { window.webContents.send('chat:event', { sessionId, session: view }); } catch { /* window closed */ } } },
  });

  const guarded = (fn) => async (_event, input) => {
    if (!enabled()) return OFF;
    try { return await fn(input || {}); } catch (error) { return { ok: false, problems: [error instanceof Error ? error.message : 'The chat request failed.'] }; }
  };

  ipcMain.handle('chat:status', async () => {
    if (!enabled()) return { ok: true, enabled: false, online: false, reason: 'The chat agent is turned off.' };
    let ready = { ok: false, reason: 'No AI model is set up.' };
    try { if (ctx.modelReady) ready = await ctx.modelReady(); } catch (error) { ready = { ok: false, reason: error instanceof Error ? error.message : 'The model could not be reached.' }; }
    online = ready.ok === true;
    return { ok: true, enabled: true, online, reason: online ? '' : ready.reason || 'The model is not reachable.', apis: toChatCatalog(operations()).operations.filter((o) => o.protocol !== 'graphql').length };
  });
  ipcMain.handle('chat:start', guarded((i) => { prune(); return service.start({ environmentId: i.environmentId, useAccessToken: i.useAccessToken }); }));
  ipcMain.handle('chat:send', guarded((i) => service.send(i.sessionId, i.text)));
  ipcMain.handle('chat:choose', guarded((i) => service.choose(i.sessionId, i.goalId, i.operationId)));
  ipcMain.handle('chat:changeChoice', guarded((i) => service.changeChoice(i.sessionId, i.goalId)));
  ipcMain.handle('chat:setInput', guarded((i) => service.setInput(i.sessionId, i.stepId, i.name, i.value)));
  ipcMain.handle('chat:confirmBinding', guarded((i) => service.confirmBinding(i.sessionId, i.stepId, i.input)));
  ipcMain.handle('chat:setEnvironment', guarded((i) => service.setEnvironment(i.sessionId, i.environmentId, { useAccessToken: i.useAccessToken === true, productionOptIn: i.productionOptIn === true })));
  const tracked = (kind, id, run) => (ctx.integration ? ctx.integration.track(kind, id, run, (r) => !(r && (r.ok === false || r.error))) : run());
  ipcMain.handle('chat:approve', guarded((i) => tracked('flow', 'approve', () => service.approve(i.sessionId, { digest: i.digest, confirmations: i.confirmations, token: i.token, confirmEnvironment: i.confirmEnvironment }))));
  ipcMain.handle('chat:cancel', guarded((i) => service.cancel(i.sessionId)));
  ipcMain.handle('chat:openStep', guarded((i) => service.openStep(i.sessionId, i.stepId)));
  ipcMain.handle('chat:get', guarded((i) => service.get(i.sessionId)));
  ipcMain.handle('chat:list', guarded(() => service.list()));
  ipcMain.handle('chat:delete', guarded((i) => service.remove(i.sessionId)));
  ipcMain.handle('chat:flows', guarded(() => service.listFlows()));
  ipcMain.handle('chat:saveFlow', guarded((i) => service.saveFlow(i.sessionId, { name: i.name, parameterize: i.parameterize })));
  ipcMain.handle('chat:runFlow', guarded((i) => tracked('flow', 'flow', () => service.runFlow(i.flowId, i.values, { environmentId: i.environmentId, useAccessToken: i.useAccessToken }))));
  ipcMain.handle('chat:renameFlow', guarded((i) => service.renameFlow(i.flowId, i.name)));
  ipcMain.handle('chat:deleteFlow', guarded((i) => service.deleteFlow(i.flowId)));
  ctx.chatService = service;
  // Old transcripts are removed the first time a conversation starts, once the profile folder is known.
  let pruned = false;
  const prune = () => { if (pruned || !dir()) return; pruned = true; try { transcript.prune(dir(), {}, Date.now()); } catch { /* retention is best effort */ } };
  ctx.chatPrune = prune;
};
