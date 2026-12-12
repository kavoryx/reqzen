'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const shop = require('../../eval/catalogs/shop.json');
const { createProfileStore } = require('../../lib/mcp/profiles');
const { createAudit } = require('../../lib/mcp/audit');
const { createApprovalQueue } = require('../../lib/mcp/approvals');
const { createGateway } = require('../../lib/mcp/gateway');
const { createMcpServer } = require('../../lib/mcp/server');

const DEV = { environmentId: 'env-dev', name: 'Dev', baseUrl: 'http://127.0.0.1:9', production: false, enabled: true };
const PROD = { environmentId: 'env-prod', name: 'Production', baseUrl: 'http://127.0.0.1:9', production: true, enabled: true };

// A second service, so scopes can differ per service.
const billing = shop.operations.filter((o) => o.operationId.startsWith('shop.payments.')).map((o) => ({ ...o, operationId: o.operationId.replace('shop.', 'billing.'), serviceId: 'billing-api', serviceName: 'Billing' }));
const operations = [...shop.operations.filter((o) => o.protocol !== 'graphql' && !o.operationId.startsWith('shop.gql')), ...billing].map((o) => ({ ...o, protocol: 'rest' }));

function setup({ environments = [DEV, PROD], clock = { t: 1_000_000_000_000 }, runStep, settings } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-mcp-'));
  const sent = [];
  const now = () => clock.t;
  const store = createProfileStore({ file: path.join(dir, 'profiles.json'), now });
  const audit = createAudit({ file: path.join(dir, 'audit.jsonl'), now });
  const approvals = createApprovalQueue({
    now, audit, settings,
    getOperations: () => operations,
    getRawOperation: (id) => ({ operationId: id }),
    runStep: runStep || (async (run) => { sent.push(run); return { ok: true, status: 200, body: JSON.stringify({ id: 1, authorization: 'Bearer abcdefghijklmnop1234567890' }), headers: {}, resultClass: 'success' }; }),
  });
  const gateway = createGateway({ profiles: store, audit, approvals, getOperations: () => operations, getEnvironments: () => environments, chatCatalog: () => operations, settings, now });
  const server = createMcpServer({ gateway });
  const open = (profile) => { const saved = store.save({ name: 'Test', ...profile }); const session = gateway.openSession(saved.profile.id); return { profile: saved.profile, ...session }; };
  return { dir, sent, store, audit, approvals, gateway, server, clock, open, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

module.exports = { setup, DEV, PROD, operations };
