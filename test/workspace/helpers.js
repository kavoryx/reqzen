// Shared builders for the workspace tests. All data is invented; secrets are obvious fakes.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-ws-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const body = (extra = {}) => ({ mode: 'raw', mediaType: 'application/json', format: 'json', value: '{"name":"widget"}', fields: [], multipartFields: [], file: null, query: '', variables: '{}', ...extra });
const request = (id, name, extra = {}) => ({ id, name, method: 'POST', url: '/v1/items', auth: 'none', authKey: '', authValue: '', query: [{ key: 'page', value: '1', enabled: true }], headers: [{ key: 'Accept', value: 'application/json', enabled: true }], body: body(), ...extra });
const item = (method, pathTemplate, extra = {}) => ({ operationId: `${method}-${pathTemplate}`, serviceName: 'shop-service', contractVersion: 'v1', httpMethod: method, pathTemplate, summary: 'An item call', contextPath: '', defaultBody: '', ...extra });

function appData() {
  return {
    id: 'ws-0001', name: 'Shop workspace',
    environments: [
      { id: 'yours:env-b', name: 'Staging', baseUrl: 'https://staging.shop.example.test', production: false, enabled: true, trustPlainHttp: false },
      { id: 'yours:env-a', name: 'Production', baseUrl: 'https://shop.example.test', production: true, enabled: true, proxyUrl: 'http://proxy.example.test:8080' },
    ],
    variables: [
      { id: 'var-1', name: 'itemId', value: '42', byEnvironment: { 'yours:env-a': '7', 'snapshot-env': '9' } },
      { id: 'var-2', name: 'region', value: '', byEnvironment: { 'yours:env-b': 'eu' } },
    ],
    customRequests: [request('req:1', 'Create item'), request('req:2', 'Create item', { method: 'PUT' }), request('req:3', 'Health', { method: 'GET', url: '/health', body: body({ mode: 'none', value: '' }) })],
    library: {
      favourites: [item('GET', '/v1/items/{id}')],
      collections: [{ id: 'col:1', name: 'Orders & items', items: [item('GET', '/v1/orders'), item('POST', '/v1/orders')] }, { id: 'col:2', name: 'Empty', items: [] }],
      hiddenApis: [item('DELETE', '/v1/items/{id}')],
    },
    flows: [{ id: 'flow-1', name: 'Cancel one order', createdAt: 1, updatedAt: 2, parameters: [{ name: 'orderId', label: 'Order', stepId: 's1', input: 'orderId', default: '15' }], steps: [{ id: 's1', operationId: 'POST-/orders/{orderId}/cancel', purpose: 'Cancel', inputs: { orderId: { kind: 'parameter', param: 'orderId' } } }] }],
    operations: [
      { operationId: 'GET-/v1/orders', serviceName: 'shop-service', serviceId: 'svc', protocol: 'rest', operationType: 'rest', httpMethod: 'GET', pathTemplate: '/v1/orders', contractVersion: 'v1', customFields: { owner: 'Team Orders', tier: '' } },
      { operationId: 'GET-/v1/items', serviceName: 'shop-service', serviceId: 'svc', protocol: 'rest', operationType: 'rest', httpMethod: 'GET', pathTemplate: '/v1/items', contractVersion: 'v1', customFields: {} },
    ],
    customFieldDefinitions: [{ key: 'owner', label: 'Owner', visible: true }, { key: 'tier', label: 'Tier', visible: false }],
    apiFieldDefinitions: [],
  };
}

module.exports = { tmp, request, item, body, appData };
