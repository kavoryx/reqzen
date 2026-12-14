// Synthetic workspaces for the benchmarks (step S69). Deterministic: the same seed always gives the same data, so two runs
// measure the same work. Nothing here looks like real customer data: generic service and resource names only.

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const RESOURCES = ['order', 'customer', 'invoice', 'payment', 'shipment', 'product', 'cart', 'review', 'address', 'refund', 'ticket', 'account', 'session', 'device', 'report', 'webhook', 'coupon', 'catalog', 'inventory', 'return'];
const VERBS = ['List', 'Get', 'Create', 'Update', 'Delete', 'Cancel', 'Archive', 'Search', 'Export', 'Approve'];
const WORDS = ['lifecycle', 'status', 'balance', 'history', 'tracking', 'preferences', 'summary', 'settings', 'metrics', 'audit', 'schedule', 'template', 'batch', 'notes'];
const METHOD_FOR = { List: 'GET', Get: 'GET', Create: 'POST', Update: 'PUT', Delete: 'DELETE', Cancel: 'POST', Archive: 'POST', Search: 'GET', Export: 'GET', Approve: 'POST' };

/** `count` REST operations spread over `services` services, shaped like a real snapshot's operations. */
function generateOperations(count = 10000, { services = 200, seed = 1 } = {}) {
  const rand = rng(seed);
  const pick = (list) => list[Math.floor(rand() * list.length)];
  const operations = [];
  for (let i = 0; i < count; i += 1) {
    const service = i % services;
    const resource = pick(RESOURCES);
    const verb = pick(VERBS);
    const word = pick(WORDS);
    const version = `v${1 + (service % 3)}`;
    const withId = verb !== 'List' && verb !== 'Create' && verb !== 'Search';
    const pathTemplate = `/svc${service}/${version}/${resource}s${withId ? `/{${resource}Id}` : ''}${rand() < 0.4 ? `/${word}` : ''}`;
    operations.push({
      operationId: `op-${i}`,
      revisionId: `rev-${i}`,
      serviceId: `svc-${service}`,
      serviceName: `service-${service}`,
      contractVersion: version,
      httpMethod: METHOD_FOR[verb],
      pathTemplate,
      summary: `${verb} ${resource} ${word}`,
      description: `${verb} the ${resource} ${word} for the given account. Returns the current ${word} and related ${pick(RESOURCES)} details.`,
      schemaComplete: true,
      protocol: 'rest',
      parameters: withId ? [{ name: `${resource}Id`, in: 'path', required: true, type: 'string' }] : [],
      customFields: {},
    });
  }
  return operations;
}

function generateSnapshot(count = 10000, options = {}) {
  const services = options.services || 200;
  return {
    format: 'api-explorer-snapshot',
    services: Array.from({ length: services }, (_, i) => ({ serviceId: `svc-${i}`, name: `service-${i}` })),
    operations: generateOperations(count, options),
    environments: [],
    serviceOverrides: [],
    customFieldDefinitions: [],
    apiFieldDefinitions: [],
  };
}

/** History entries in the shape lib/requestHistory.js stores, for a store that already has `count` runs. */
function generateHistoryInputs(count = 50000, { operations = 10000, seed = 2 } = {}) {
  const rand = rng(seed);
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const op = Math.floor(rand() * operations);
    const status = rand() < 0.9 ? 200 : (rand() < 0.5 ? 404 : 500);
    out.push({
      workspaceId: 'ws-bench',
      operationId: `op-${op}`,
      environmentName: rand() < 0.5 ? 'staging' : 'dev',
      operation: { method: 'GET', path: `/svc${op % 200}/v1/orders/{orderId}`, summary: `Get order ${op}`, serviceId: `svc-${op % 200}`, serviceName: `service-${op % 200}`, contractVersion: 'v1' },
      request: { method: 'GET', url: `http://127.0.0.1:9/svc${op % 200}/v1/orders/${i}` },
      response: { status, durationMs: Math.round(rand() * 400), sizeBytes: 500 + Math.round(rand() * 5000), problems: [] },
      outcome: status < 400 ? 'success' : 'error',
      createdAt: new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString(),
    });
  }
  return out;
}

/** A source tree of `files` small Spring-style controller files in `dir`, for the scan benchmark. */
function writeScanTree(dir, files = 400, { seed = 3 } = {}) {
  const fs = require('fs');
  const path = require('path');
  const rand = rng(seed);
  const base = path.join(dir, 'src', 'main', 'java', 'com', 'example', 'bench');
  fs.mkdirSync(base, { recursive: true });
  for (let i = 0; i < files; i += 1) {
    const resource = RESOURCES[Math.floor(rand() * RESOURCES.length)];
    const name = `${resource[0].toUpperCase()}${resource.slice(1)}Controller${i}`;
    fs.writeFileSync(path.join(base, `${name}.java`), [
      'package com.example.bench;',
      'import org.springframework.web.bind.annotation.*;',
      '@RestController',
      `@RequestMapping("/api/v1/${resource}s${i}")`,
      `public class ${name} {`,
      '  @GetMapping',
      `  public Object list() { return null; }`,
      '  @GetMapping("/{id}")',
      `  public Object get(@PathVariable String id) { return null; }`,
      '  @PostMapping',
      `  public Object create(@RequestBody Object body) { return null; }`,
      '  @DeleteMapping("/{id}")',
      `  public void delete(@PathVariable String id) { }`,
      '}',
      '',
    ].join('\n'));
  }
  return dir;
}

module.exports = { rng, generateOperations, generateSnapshot, generateHistoryInputs, writeScanTree, RESOURCES };
