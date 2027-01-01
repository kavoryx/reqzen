// Between the app's own stores and the workspace bundle (step S67). Both directions are lossless for what the format holds:
// exporting and importing again gives the same data. List order is not kept (files are sorted by name), which the app does not rely on.
//
// bundle = {
//   workspace:    { id, name, defaults: { variables, variablesByOtherEnvironment, collections, hiddenApis, customFieldDefinitions, apiFieldDefinitions } },
//   environments: [{ id, name, baseUrl, production, enabled, ...options, variables: { name: value } }],
//   requests:     [{ folder, kind: 'custom', ...request } | { folder, kind: 'api', collectionId, item }],
//   flows:        [flow],
//   overrides:    [{ identity, operationId, edits: { 'customFields.key': { value, base } } }],
// }
const { keyOf } = require('../operationIdentity');
const { sortBy, slug } = require('./format');

const OPTION_KEYS = ['trustPlainHttp', 'allowInvalidCertificate', 'proxyUrl', 'noProxy', 'clientCertificateId'];
const FAVOURITES = 'favourites';
const SAVED = 'saved';

// The api id is worked out from what an API is (lib/apiId.js), so shared workspace files do not store it.
const withoutApiId = ({ apiId, ...item }) => item;
const itemName = (item) => (item.protocol === 'graphql' ? `${item.operationType || 'query'} ${item.graphqlField}` : `${item.httpMethod} ${item.pathTemplate}`);

function fromApp({ id, name, environments = [], variables = [], customRequests = [], library = {}, flows = [], operations = [], customFieldDefinitions = [], apiFieldDefinitions = [] }) {
  const userEnvIds = new Set(environments.map((e) => e.id));
  const defaults = {
    variables: sortBy(variables.map((v) => ({ id: v.id, name: v.name, value: v.value || '' })), 'name', 'id'),
    variablesByOtherEnvironment: {},
    collections: sortBy((library.collections || []).map((c) => ({ id: c.id, name: c.name })), 'name', 'id'),
    hiddenApis: sortBy((library.hiddenApis || []).map(withoutApiId), itemName, (i) => i.serviceName),
    customFieldDefinitions, apiFieldDefinitions,
  };
  for (const v of variables) {
    for (const [envId, value] of Object.entries(v.byEnvironment || {})) {
      if (userEnvIds.has(envId)) continue;
      (defaults.variablesByOtherEnvironment[envId] = defaults.variablesByOtherEnvironment[envId] || {})[v.name] = value;
    }
  }
  const envFiles = sortBy(environments, 'name', 'id').map((e) => {
    const out = { id: e.id, name: e.name, baseUrl: e.baseUrl, production: e.production === true, enabled: e.enabled !== false, variables: {} };
    for (const key of OPTION_KEYS) if (e[key] !== undefined && e[key] !== '' && e[key] !== false) out[key] = e[key];
    for (const v of variables) if (v.byEnvironment && typeof v.byEnvironment[e.id] === 'string') out.variables[v.name] = v.byEnvironment[e.id];
    return out;
  });
  const requests = [
    ...customRequests.map((r) => ({ folder: SAVED, kind: 'custom', ...r })),
    ...(library.favourites || []).map((item) => ({ folder: FAVOURITES, kind: 'api', collectionId: null, item: withoutApiId(item) })),
    ...(library.collections || []).flatMap((c) => c.items.map((item) => ({ folder: slug(c.name, 'collection'), kind: 'api', collectionId: c.id, item: withoutApiId(item) }))),
  ];
  const overrides = [];
  for (const op of operations) {
    const fields = op.customFields && typeof op.customFields === 'object' ? Object.entries(op.customFields).filter(([, v]) => typeof v === 'string' && v !== '') : [];
    if (!fields.length) continue;
    overrides.push({ identity: keyOf(op), operationId: op.operationId, edits: Object.fromEntries(fields.map(([k, value]) => [`customFields.${k}`, { value, base: null }])) });
  }
  return {
    workspace: { id, name, defaults },
    environments: envFiles,
    requests,
    flows: sortBy(flows, 'name', 'id'),
    overrides: sortBy(overrides, 'identity'),
  };
}

function toApp(bundle) {
  const defaults = (bundle.workspace && bundle.workspace.defaults) || {};
  const envs = bundle.environments || [];
  const variables = (defaults.variables || []).map((v) => {
    const byEnvironment = {};
    for (const e of envs) if (e.variables && typeof e.variables[v.name] === 'string') byEnvironment[e.id] = e.variables[v.name];
    for (const [envId, map] of Object.entries(defaults.variablesByOtherEnvironment || {})) if (map && typeof map[v.name] === 'string') byEnvironment[envId] = map[v.name];
    return { id: v.id, name: v.name, value: v.value || '', byEnvironment };
  });
  const environments = envs.map((e) => {
    const out = { id: e.id, name: e.name, baseUrl: e.baseUrl, production: e.production === true, enabled: e.enabled !== false };
    for (const key of OPTION_KEYS) if (e[key] !== undefined) out[key] = e[key];
    return out;
  });
  const requests = bundle.requests || [];
  const customRequests = requests.filter((r) => r.kind === 'custom').map(({ folder, kind, ...rest }) => rest);
  const apis = requests.filter((r) => r.kind === 'api');
  const library = {
    favourites: apis.filter((r) => !r.collectionId).map((r) => r.item),
    collections: (defaults.collections || []).map((c) => ({ id: c.id, name: c.name, items: apis.filter((r) => r.collectionId === c.id).map((r) => r.item) })),
    hiddenApis: defaults.hiddenApis || [],
  };
  return {
    workspace: { id: bundle.workspace && bundle.workspace.id, name: bundle.workspace && bundle.workspace.name },
    environments, variables, customRequests, library,
    flows: bundle.flows || [], overrides: bundle.overrides || [],
    customFieldDefinitions: defaults.customFieldDefinitions || [], apiFieldDefinitions: defaults.apiFieldDefinitions || [],
  };
}

module.exports = { fromApp, toApp, itemName, FAVOURITES, SAVED };
