const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

test('checked requests persist history and opt-in response mappings across restarts', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-history-integration-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'snapshot.json');
  const operation = { operationId: 'orders', revisionId: 'r1', serviceId: 's1', serviceName: 'Orders', httpMethod: 'GET', pathTemplate: '/orders' };
  fs.writeFileSync(file, JSON.stringify({
    format: 'api-explorer-snapshot', formatVersion: 1,
    services: [{ serviceId: 's1', name: 'Orders' }],
    environments: [{ environmentId: 'dev', name: 'Dev', baseUrl: 'https://dev.example', enabled: true }],
    operations: [operation],
  }));
  let response = { status: 200, headers: {}, body: '{"data":{"id":"first"}}' };
  let sends = 0;
  const http = require('../lib/httpRun');

  async function start() {
    const handlers = {};
    let appData = dir;
    const app = {
      getPath: (name) => name === 'userData' ? appData : dir,
      setPath: (_name, value) => { appData = value; },
      whenReady: () => Promise.resolve(),
      on: () => {},
    };
    class Window {
      constructor() { this.webContents = { on: () => {} }; }
      loadFile() { return Promise.resolve(); }
      static fromWebContents() { return null; }
    }
    const electron = {
      app, BrowserWindow: Window,
      dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [file] }) },
      ipcMain: { handle: (name, handler) => { handlers[name] = handler; }, on: () => {} },
      Menu: { buildFromTemplate: () => ({}), setApplicationMenu: () => {} },
      nativeTheme: { on: () => {}, shouldUseDarkColors: false },
      session: { defaultSession: { webRequest: { onHeadersReceived: () => {} }, setPermissionRequestHandler() {}, setPermissionCheckHandler() {} } },
    };
    const originalLoad = Module._load;
    Module._load = function (request, ...args) {
      if (request === 'electron') return electron;
      if (/(^|\/)httpRun$/.test(request)) return { ...http, send: async () => { sends += 1; return response; } };
      return originalLoad.call(this, request, ...args);
    };
    try {
      delete require.cache[require.resolve('../main')];
      require('../main');
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      Module._load = originalLoad;
    }
    return handlers;
  }

  let ipc = await start();
  const event = { sender: {} };
  const opened = await ipc['snapshot:open'](event);
  const saved = ipc['variables:save'](event, { name: 'orderId', value: '', byEnvironment: { dev: 'initial' } });
  const variableId = saved.variables[0].id;
  const mapping = ipc['responseMappings:save'](event, {
    workspaceId: opened.id, operationId: operation.operationId, variableId, environmentId: 'dev', segments: ['data', 'id'],
  });
  assert.equal(mapping.ok, true);
  const run = {
    operation, method: 'GET', url: 'https://dev.example/orders', headers: {}, body: null,
    environmentId: 'dev', environmentName: 'Dev', confirmEnvironment: 'Dev', noAuth: true,
    draft: {
      environmentId: 'dev',
      useAccessToken: false,
      acceptIncomplete: false,
      values: { customer: 'Acme' },
      document: 'Load Acme orders',
      headers: 'Accept: application/json',
      body: { mode: 'none', mediaType: '', format: 'json', value: '', fields: [], multipartFields: [], file: null, query: '', variables: '{}' },
    },
  };
  const first = await ipc['request:run'](event, run);
  assert.equal(first.status, 200);
  assert.equal(ipc['history:get'](event, first.historyId).entry.request.draft.values.customer, 'Acme');
  assert.equal(ipc['history:get'](event, first.historyId).entry.request.draft.environmentId, 'dev');
  assert.equal(ipc['variables:list']().variables[0].byEnvironment.dev, 'first');
  assert.equal(ipc['history:get'](event, first.historyId).entry.response.body, response.body);

  response = { status: 200, headers: {}, body: '{"data":{}}' };
  const missing = await ipc['request:run'](event, run);
  assert.match(missing.mappingWarnings[0], /not found/);
  assert.match(ipc['responseMappings:list']().mappings[0].lastError, /not found/);
  response = { status: 500, headers: {}, body: '{"data":{"id":"error"}}' };
  await ipc['request:run'](event, run);
  assert.equal(ipc['variables:list']().variables[0].byEnvironment.dev, 'first');
  assert.match(ipc['responseMappings:list']().mappings[0].lastError, /not found/);
  const before = sends;
  const refused = await ipc['request:run'](event, { ...run, url: 'https://other.example/orders' });
  assert.equal(refused.ok, false);
  assert.equal(sends, before);

  ipc = await start();
  ipc['snapshot:select'](event, { id: opened.id });
  assert.match(ipc['responseMappings:list']().mappings[0].lastError, /not found/);
  response = { status: 200, headers: {}, body: '{"data":{"id":"second"}}' };
  await ipc['request:run'](event, run);
  assert.equal(ipc['variables:list']().variables[0].byEnvironment.dev, 'second');
  assert.equal(ipc['responseMappings:list']().mappings[0].lastError, '');
  const rename = fs.renameSync;
  let mappingWrites = 0;
  response = { status: 200, headers: {}, body: '{"data":{"id":"third"}}' };
  try {
    fs.renameSync = (source, destination) => {
      if (String(destination).endsWith('response-mappings.json') && ++mappingWrites === 2) throw new Error('mapping write failed');
      return rename(source, destination);
    };
    const failed = await ipc['request:run'](event, run);
    assert.match(failed.mappingWarnings[0], /could not be updated/i);
    assert.match(ipc['responseMappings:list']().mappings[0].lastError, /did not finish/);
  } finally {
    fs.renameSync = rename;
  }
  ipc = await start();
  ipc['snapshot:select'](event, { id: opened.id });
  assert.match(ipc['responseMappings:list']().mappings[0].lastError, /did not finish/);
  await ipc['request:run'](event, run);
  assert.equal(ipc['responseMappings:list']().mappings[0].lastError, '');
  assert.equal(ipc['history:list'](event, { workspaceId: opened.id }).total, 7);
});
