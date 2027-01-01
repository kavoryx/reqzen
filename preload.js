// The only bridge between the page and Electron. It exposes a few functions: open a snapshot file, send one checked request, and ask the local model for help.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  platform: process.platform === 'darwin' ? 'mac' : process.platform === 'win32' ? 'win' : 'linux',
  openSnapshot: (options) => ipcRenderer.invoke('snapshot:open', options),
  listSnapshots: () => ipcRenderer.invoke('snapshot:list'),
  selectSnapshot: (id) => ipcRenderer.invoke('snapshot:select', { id }),
  removeSnapshot: (id) => ipcRenderer.invoke('snapshot:remove', { id }),
  renameSnapshot: (id, name) => ipcRenderer.invoke('snapshot:rename', { id, name }),
  compareSnapshots: (input) => ipcRenderer.invoke('snapshot:compare', input),
  mergeSnapshots: (input) => ipcRenderer.invoke('snapshot:merge', input),
  saveSnapshotCustomFields: (input) => ipcRenderer.invoke('snapshot:saveCustomFields', input),
  lastSnapshot: () => ipcRenderer.invoke('snapshot:last'),
  runRequest: (run) => ipcRenderer.invoke('request:run', run),
  introspectGraphql: (input) => ipcRenderer.invoke('graphql:introspect', input),
  probeModel: (input) => ipcRenderer.invoke('models:probe', input),
  cancelRequest: (input) => ipcRenderer.invoke('request:cancel', input),
  pickRequestFile: () => ipcRenderer.invoke('request:filePick'),
  listRequestHistory: (input) => ipcRenderer.invoke('history:list', input),
  listRecentApis: (input) => ipcRenderer.invoke('history:recent', input),
  hideRecentApi: (key) => ipcRenderer.invoke('history:hideRecent', { key }),
  clearRecentApis: () => ipcRenderer.invoke('history:clearRecent'),
  getRequestHistory: (id) => ipcRenderer.invoke('history:get', id),
  pinRequestHistory: (input) => ipcRenderer.invoke('history:pin', input),
  deleteRequestHistory: (id) => ipcRenderer.invoke('history:delete', id),
  clearRequestHistory: (input) => ipcRenderer.invoke('history:clear', input),
  exportRequestHistory: (id) => ipcRenderer.invoke('history:export', id),
  saveLargeResponse: (id) => ipcRenderer.invoke('largeResponse:save', id),
  openLargeResponse: (id) => ipcRenderer.invoke('largeResponse:open', id),
  listCaptureRules: () => ipcRenderer.invoke('captures:listRules'),
  saveCaptureRule: (input) => ipcRenderer.invoke('captures:saveRule', input),
  deleteCaptureRule: (id) => ipcRenderer.invoke('captures:deleteRule', id),
  listCapturedValues: (input) => ipcRenderer.invoke('captures:values', input),
  clearCapturedValues: () => ipcRenderer.invoke('captures:clear'),
  parseRunnerData: (input) => ipcRenderer.invoke('runner:parse', input),
  startDataRun: (input) => ipcRenderer.invoke('runner:start', input),
  dataRunStatus: (id) => ipcRenderer.invoke('runner:status', id),
  cancelDataRun: (id) => ipcRenderer.invoke('runner:cancel', id),
  oauthStatus: (input) => ipcRenderer.invoke('oauth:status', input),
  cancelOAuth: (input) => ipcRenderer.invoke('oauth:cancel', input),
  disconnectOAuth: (input) => ipcRenderer.invoke('oauth:disconnect', input),
  onOAuthPrompt: (callback) => {
    const handler = (_event, value) => callback(value);
    ipcRenderer.on('oauth:prompt', handler);
    return () => ipcRenderer.removeListener('oauth:prompt', handler);
  },
  listCookies: (environmentId) => ipcRenderer.invoke('cookies:list', environmentId),
  clearCookies: (environmentId) => ipcRenderer.invoke('cookies:clear', environmentId),
  previewRunValues: (input) => ipcRenderer.invoke('captures:preview', input),
  getScript: (id) => ipcRenderer.invoke('scripts:get', id),
  saveScript: (input) => ipcRenderer.invoke('scripts:save', input),
  setScriptEnabled: (input) => ipcRenderer.invoke('scripts:setEnabled', input),
  acknowledgeScripting: () => ipcRenderer.invoke('scripts:acknowledge'),
  deleteScript: (id) => ipcRenderer.invoke('scripts:delete', id),
  importScripts: (input) => ipcRenderer.invoke('scripts:import', input),
  listResponseMappings: () => ipcRenderer.invoke('responseMappings:list'),
  saveResponseMapping: (input) => ipcRenderer.invoke('responseMappings:save', input),
  deleteResponseMapping: (id) => ipcRenderer.invoke('responseMappings:delete', id),
  modelStatus: () => ipcRenderer.invoke('model:status'),
  listModels: (input) => ipcRenderer.invoke('model:list', input),
  onModelSettingsChanged: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('model:settings-changed', handler);
    return () => ipcRenderer.removeListener('model:settings-changed', handler);
  },
  askAgents: (input) => ipcRenderer.invoke('agent:search', input),
  fillFromDescription: (input) => ipcRenderer.invoke('assist:plan', input),
  listEnvironments: () => ipcRenderer.invoke('env:list'),
  getEnvironmentOrder: () => ipcRenderer.invoke('env:orderGet'),
  saveEnvironmentOrder: (ids) => ipcRenderer.invoke('env:orderSave', { ids }),
  saveEnvironment: (input) => ipcRenderer.invoke('env:save', input),
  deleteEnvironment: (id) => ipcRenderer.invoke('env:delete', id),
  saveEnvironmentOverride: (input) => ipcRenderer.invoke('env:overrideSave', input),
  resetEnvironmentOverride: (id) => ipcRenderer.invoke('env:overrideReset', id),
  hideEnvironment: (id) => ipcRenderer.invoke('env:hide', id),
  listVariables: () => ipcRenderer.invoke('variables:list'),
  saveVariable: (input) => ipcRenderer.invoke('variables:save', input),
  deleteVariable: (id) => ipcRenderer.invoke('variables:delete', id),
  listPayloads: () => ipcRenderer.invoke('payloads:list'),
  savePayload: (input) => ipcRenderer.invoke('payloads:save', input),
  getLibrary: () => ipcRenderer.invoke('library:get'),
  saveLibrary: (library) => ipcRenderer.invoke('library:save', { library }),
  exportCollection: (input) => ipcRenderer.invoke('library:export', input),
  importCollection: () => ipcRenderer.invoke('library:import'),
  listTokenTypes: () => ipcRenderer.invoke('tokenTypes:list'),
  listConfirmations: () => ipcRenderer.invoke('confirmations:list'),
  scanGitHub: (input) => ipcRenderer.invoke('github:scan', input),
  getScanRules: () => ipcRenderer.invoke('scanRules:get'),
  listKeptClones: () => ipcRenderer.invoke('github:listClones'),
  deleteKeptClone: (input) => ipcRenderer.invoke('github:deleteClone', input),
  pickFolder: () => ipcRenderer.invoke('folder:pick'),
  exportCatalog: (input) => ipcRenderer.invoke('catalog:export', input),
  findLocalProjects: (input) => ipcRenderer.invoke('projects:findLocal', input),
  findGitHubProjects: (input) => ipcRenderer.invoke('projects:findGitHub', input),
  getDocs: () => ipcRenderer.invoke('docs:get'),
  saveDocSettings: (input) => ipcRenderer.invoke('docs:settings', input),
  getDocJob: () => ipcRenderer.invoke('docs:job'),
  stopDocJob: () => ipcRenderer.invoke('docs:jobStop'),
  setDocKey: (input) => ipcRenderer.invoke('docs:key', input),
  generateDocs: (input) => ipcRenderer.invoke('docs:generate', input),
  generateOverview: (input) => ipcRenderer.invoke('docs:overview', input),
  saveScanRules: (input) => ipcRenderer.invoke('scanRules:save', input),
  aboutInfo: () => ipcRenderer.invoke('about:info'),
  aboutNotices: () => ipcRenderer.invoke('about:notices'),
  updateStatus: () => ipcRenderer.invoke('update:status'),
  updateCheck: () => ipcRenderer.invoke('update:check'),
  updateApply: (input) => ipcRenderer.invoke('update:apply', input),
  updateRollback: (input) => ipcRenderer.invoke('update:rollback', input),
  updateChannel: (input) => ipcRenderer.invoke('update:channel', input),
  consentStatus: (input) => ipcRenderer.invoke('consent:status', input),
  consentAccept: (input) => ipcRenderer.invoke('consent:accept', input),
  suggestScanRules: (input) => ipcRenderer.invoke('scanRules:suggest', input),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  setWindowAppearance: (mode) => ipcRenderer.invoke('window:appearance', mode),
  setTextScale: (scale) => ipcRenderer.invoke('window:text-scale', scale),
  onCloseRequest: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('window:close-request', handler);
    return () => ipcRenderer.removeListener('window:close-request', handler);
  },
  onSettingsOpen: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('settings:open', handler);
    return () => ipcRenderer.removeListener('settings:open', handler);
  },
  listCommands: () => ipcRenderer.invoke('commands:list'),
  takePendingFolder: () => ipcRenderer.invoke('window:pending-folder'),
  onFolderOpenRequested: (callback) => {
    const handler = (_event, value) => callback(value);
    ipcRenderer.on('folder:open-requested', handler);
    return () => ipcRenderer.removeListener('folder:open-requested', handler);
  },
  getSystemAccent: () => ipcRenderer.invoke('window:accent'),
  onSystemAccentChanged: (callback) => {
    const handler = (_event, value) => callback(value);
    ipcRenderer.on('accent:changed', handler);
    return () => ipcRenderer.removeListener('accent:changed', handler);
  },
  getMaterial: () => ipcRenderer.invoke('window:material'),
  onMaterialChanged: (callback) => {
    const handler = (_event, material) => callback(material);
    ipcRenderer.on('material:changed', handler);
    return () => ipcRenderer.removeListener('material:changed', handler);
  },
  openSettingsWindow: (input) => ipcRenderer.invoke('window:open-settings', input),
  onWorkspaceChanged: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('workspace:changed', handler);
    return () => ipcRenderer.removeListener('workspace:changed', handler);
  },
  onSettingsSection: (callback) => {
    const handler = (_event, section) => callback(section);
    ipcRenderer.on('settings:section', handler);
    return () => ipcRenderer.removeListener('settings:section', handler);
  },
  setCommandState: (state) => ipcRenderer.invoke('commands:state', state),
  onCommand: (callback) => {
    const handler = (_event, id) => { if (typeof id === 'string') callback(id); };
    ipcRenderer.on('command:run', handler);
    return () => ipcRenderer.removeListener('command:run', handler);
  },
  findInPage: (input) => ipcRenderer.invoke('find:run', input),
  stopFind: () => ipcRenderer.invoke('find:stop'),
  onFindOpen: (callback) => {
    const handler = () => callback();
    ipcRenderer.on('find:open', handler);
    return () => ipcRenderer.removeListener('find:open', handler);
  },
  onFindResult: (callback) => {
    const handler = (_event, result) => callback(result);
    ipcRenderer.on('find:result', handler);
    return () => ipcRenderer.removeListener('find:result', handler);
  },
  saveConfirmations: (input) => ipcRenderer.invoke('confirmations:save', input),
  confirmationRequired: (input) => ipcRenderer.invoke('confirmations:required', input),
  saveTokenType: (input) => ipcRenderer.invoke('tokenTypes:save', input),
  exportWorkspace: (input) => ipcRenderer.invoke('workspace:export', input),
  importWorkspace: () => ipcRenderer.invoke('workspace:import'),
  fetchToken: (input) => ipcRenderer.invoke('token:fetch', input),
  getPreferences: () => ipcRenderer.invoke('preferences:get'),
  savePreferences: (preferences) => ipcRenderer.invoke('preferences:save', { preferences }),
  listCustomRequests: () => ipcRenderer.invoke('customRequests:list'),
  saveCustomRequest: (input) => ipcRenderer.invoke('customRequests:save', input),
  deleteCustomRequest: (id) => ipcRenderer.invoke('customRequests:delete', id),
  cancelScan: () => ipcRenderer.invoke('github:scanCancel'),
  listCertificateAuthorities: () => ipcRenderer.invoke('network:caList'),
  addCertificateAuthority: (input) => ipcRenderer.invoke('network:caAdd', input),
  removeCertificateAuthority: (id) => ipcRenderer.invoke('network:caRemove', { id }),
  listClientCertificates: () => ipcRenderer.invoke('network:clientList'),
  addClientCertificate: (input) => ipcRenderer.invoke('network:clientAdd', input),
  removeClientCertificate: (id) => ipcRenderer.invoke('network:clientRemove', { id }),
  listStorage: () => ipcRenderer.invoke('storage:list'),
  restoreStorage: (store, backupId) => ipcRenderer.invoke('storage:restore', { store, backupId }),
  resetStorage: (store) => ipcRenderer.invoke('storage:reset', { store }),
  discoverProjects: (input) => ipcRenderer.invoke('home:discover', input),
  getActivation: () => ipcRenderer.invoke('activation:get'),
  setActivationEnabled: (input) => ipcRenderer.invoke('activation:setEnabled', input),
  recordActivation: (input) => ipcRenderer.invoke('activation:record', input),
  clearActivation: () => ipcRenderer.invoke('activation:clear'),
  mcpStatus: () => ipcRenderer.invoke('mcp:status'),
  saveMcpProfile: (input) => ipcRenderer.invoke('mcp:profileSave', input),
  removeMcpProfile: (input) => ipcRenderer.invoke('mcp:profileRemove', input),
  openMcpSession: (input) => ipcRenderer.invoke('mcp:sessionOpen', input),
  closeMcpSession: (input) => ipcRenderer.invoke('mcp:sessionClose', input),
  listMcpActions: () => ipcRenderer.invoke('mcp:actions'),
  approveMcpAction: (input) => ipcRenderer.invoke('mcp:actionApprove', input),
  rejectMcpAction: (input) => ipcRenderer.invoke('mcp:actionReject', input),
  mcpAudit: (input) => ipcRenderer.invoke('mcp:audit', input),
  exportMcpAudit: () => ipcRenderer.invoke('mcp:auditExport'),
  rulePacksStatus: () => ipcRenderer.invoke('rulepacks:status'),
  listRulePacks: () => ipcRenderer.invoke('rulepacks:list'),
  inspectRulePack: (input) => ipcRenderer.invoke('rulepacks:inspect', input),
  installRulePack: (input) => ipcRenderer.invoke('rulepacks:install', input),
  uninstallRulePack: (input) => ipcRenderer.invoke('rulepacks:uninstall', input),
  testRulePack: (input) => ipcRenderer.invoke('rulepacks:test', input),
  testRulePackOnFolder: (input) => ipcRenderer.invoke('rulepacks:testFolder', input),
  trustRulePackKey: (input) => ipcRenderer.invoke('rulepacks:trust', input),
  untrustRulePackKey: (input) => ipcRenderer.invoke('rulepacks:untrust', input),
  rulePackRegistry: (input) => ipcRenderer.invoke('rulepacks:registryIndex', input),
  fetchRulePack: (input) => ipcRenderer.invoke('rulepacks:registryFetch', input),
  readinessStatus: () => ipcRenderer.invoke('readiness:status'),
  readinessScore: () => ipcRenderer.invoke('readiness:score'),
  readinessSuggest: (input) => ipcRenderer.invoke('readiness:suggest', input),
  readinessAccept: (input) => ipcRenderer.invoke('readiness:accept', input),
  readinessUndo: (input) => ipcRenderer.invoke('readiness:undo', input),
  readinessExport: (input) => ipcRenderer.invoke('readiness:export', input),
  streamStatus: () => ipcRenderer.invoke('stream:status'),
  openStream: (input) => ipcRenderer.invoke('stream:open', input),
  sendStreamMessage: (input) => ipcRenderer.invoke('stream:send', input),
  stopStream: (id) => ipcRenderer.invoke('stream:stop', id),
  pollStream: (input) => ipcRenderer.invoke('stream:poll', input),
  exportStream: (input) => ipcRenderer.invoke('stream:export', input),
  releaseStream: (id) => ipcRenderer.invoke('stream:release', id),
  endStream: (id) => ipcRenderer.invoke('stream:end', id),
  loadGrpcProto: (input) => ipcRenderer.invoke('grpc:load', input),
  importGrpcProto: () => ipcRenderer.invoke('grpc:import'),
  reflectGrpc: (input) => ipcRenderer.invoke('grpc:reflect', input),
  exportWorkspaceFolder: (input) => ipcRenderer.invoke('workspaceFolder:export', input),
  previewWorkspaceFolder: () => ipcRenderer.invoke('workspaceFolder:preview'),
  importWorkspaceFolder: (input) => ipcRenderer.invoke('workspaceFolder:import', input),
  rescanReport: () => ipcRenderer.invoke('workspaceFolder:rescanReport'),
  helpContent: () => ipcRenderer.invoke('help:content'),
  loadSession: () => ipcRenderer.invoke('session:load'),
  saveSession: (session) => ipcRenderer.invoke('session:save', { session }),
  clearSession: () => ipcRenderer.invoke('session:clear'),
  listProfiles: () => ipcRenderer.invoke('profile:list'),
  createProfile: (input) => ipcRenderer.invoke('profile:create', input),
  renameProfile: (input) => ipcRenderer.invoke('profile:rename', input),
  setProfileSensitive: (input) => ipcRenderer.invoke('profile:setSensitive', input),
  removeProfile: (input) => ipcRenderer.invoke('profile:remove', input),
  switchProfile: (input) => ipcRenderer.invoke('profile:switch', input),
  sampleStatus: () => ipcRenderer.invoke('sample:status'),
  startSample: () => ipcRenderer.invoke('sample:start'),
  removeSample: () => ipcRenderer.invoke('sample:remove'),
  chatStatus: () => ipcRenderer.invoke('chat:status'),
  startChat: (input) => ipcRenderer.invoke('chat:start', input),
  sendChat: (input) => ipcRenderer.invoke('chat:send', input),
  chooseChat: (input) => ipcRenderer.invoke('chat:choose', input),
  changeChatChoice: (input) => ipcRenderer.invoke('chat:changeChoice', input),
  setChatInput: (input) => ipcRenderer.invoke('chat:setInput', input),
  confirmChatBinding: (input) => ipcRenderer.invoke('chat:confirmBinding', input),
  setChatEnvironment: (input) => ipcRenderer.invoke('chat:setEnvironment', input),
  approveChat: (input) => ipcRenderer.invoke('chat:approve', input),
  cancelChat: (input) => ipcRenderer.invoke('chat:cancel', input),
  openChatStep: (input) => ipcRenderer.invoke('chat:openStep', input),
  getChat: (input) => ipcRenderer.invoke('chat:get', input),
  listChats: () => ipcRenderer.invoke('chat:list'),
  deleteChat: (input) => ipcRenderer.invoke('chat:delete', input),
  listChatFlows: () => ipcRenderer.invoke('chat:flows'),
  saveChatFlow: (input) => ipcRenderer.invoke('chat:saveFlow', input),
  runChatFlow: (input) => ipcRenderer.invoke('chat:runFlow', input),
  renameChatFlow: (input) => ipcRenderer.invoke('chat:renameFlow', input),
  deleteChatFlow: (input) => ipcRenderer.invoke('chat:deleteFlow', input),
  onChatEvent: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('chat:event', handler);
    return () => ipcRenderer.removeListener('chat:event', handler);
  },
});
