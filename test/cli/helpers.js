'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { main } = require('../../cli/index');
const rest = require('../fixtures/servers/rest');

const SAMPLE = path.join(__dirname, '..', 'fixtures', 'scan-sample', 'shop-service');
const TOKEN = 'abcdefghijklmnopQRSTUV1234567890xyz';

function sink() { const s = new PassThrough(); let text = ''; s.on('data', (d) => { text += d; }); return { stream: s, text: () => text }; }

async function cli(argv, { env = {}, cwd, stdin } = {}) {
  const out = sink(); const err = sink();
  const exit = await main(argv, { env: { ...env }, stdout: out.stream, stderr: err.stream, cwd, stdin });
  return { exit, out: out.text(), err: err.text() };
}

/** A temp folder with a scanned snapshot, a fixture server, an environments file and flow files for the sample project. */
async function workspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-cli-'));
  const server = await rest.start();
  const scanned = await cli(['scan', SAMPLE, '--service', 'shop', '--out', 'snap.json'], { cwd: dir });
  if (scanned.exit !== 0) throw new Error(`scan failed: ${scanned.err}`);
  const snapshot = JSON.parse(fs.readFileSync(path.join(dir, 'snap.json'), 'utf8'));
  const op = (method, p) => snapshot.operations.find((o) => o.httpMethod === method && o.pathTemplate === p).operationId;
  const ids = { list: op('GET', '/shop/v1/items'), get: op('GET', '/shop/v1/items/{itemId}'), create: op('POST', '/shop/v1/items'), remove: op('DELETE', '/shop/v1/items/{itemId}') };
  const write = (name, value) => fs.writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
  write('envs.json', [{ name: 'Local', baseUrl: server.url, trustPlainHttp: true }, { name: 'Prod', baseUrl: server.url, production: true, trustPlainHttp: true }]);
  // The scanner reads the list operation's pageable argument as a required query value named "0"; the read flow uses the get operation instead.
  write('read.flow.json', { name: 'read item', parameters: [], steps: [{ id: 's1', operationId: ids.get, purpose: 'read one item', inputs: { itemId: { kind: 'literal', value: 'item-1' } } }] });
  write('param.flow.json', { name: 'get item', parameters: [{ name: 'itemId', label: 'Item', default: 'item-1' }], steps: [{ id: 's1', operationId: ids.get, purpose: 'get', inputs: { itemId: { kind: 'parameter', param: 'itemId' } } }] });
  write('write.flow.json', { name: 'create item', parameters: [{ name: 'itemName', label: 'Name', default: 'pen' }], steps: [{ id: 's1', operationId: ids.create, purpose: 'create', inputs: {}, body: { name: '{{itemName}}', price: 3 } }] });
  write('delete.flow.json', { name: 'delete item', parameters: [], steps: [{ id: 's1', operationId: ids.remove, purpose: 'delete', inputs: { itemId: { kind: 'literal', value: 'item-1' } } }] });
  write('data.csv', 'itemId\nitem-1\nitem-2\nnope\n');
  return { dir, server, ids, snapshot, write, close: async () => { await server.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

const RUN = ['--catalog', 'snap.json', '--env-file', 'envs.json'];
module.exports = { cli, workspace, RUN, TOKEN, SAMPLE };
