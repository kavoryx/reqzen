// A gRPC server on loopback (HTTP/2 without TLS). Fake data only. Covers unary, server-streaming, client-streaming, bidirectional,
// errors, a slow call for deadlines, an oversized message, and (when asked) server reflection.
const http2 = require('http2');
const fs = require('fs');
const path = require('path');
const { listen, runStandalone } = require('./_start');
const { buildSchema } = require('../../../lib/grpc/proto');
const { encodeMessage, decodeMessage } = require('../../../lib/grpc/codec');
const { frameMessage, MessageParser } = require('../../../lib/grpc/messageFrames');

const PROTO = fs.readFileSync(path.join(__dirname, '..', 'grpc', 'shop.proto'), 'utf8');
const ITEMS = { 'item-1': { id: 'item-1', name: 'Fixture widget', count: '3', tags: ['a', 'b'] }, 'item-2': { id: 'item-2', name: 'Fixture gadget', count: '5', tags: [] } };

// Answers reflection from the same .proto the service is written in. `versions` picks which reflection names are served.
function reflectionService({ schema, versions = ['v1', 'v1alpha'] } = {}) {
  const { encodeFileDescriptor } = require('../../../lib/grpc/descriptors');
  const { proto } = require('../../../lib/grpc/reflection');
  return (stream, headers, { respond, finishWith }) => {
    const version = /v1alpha/.test(headers[':path']) ? 'v1alpha' : 'v1';
    if (!versions.includes(version)) { stream.respond({ ':status': 200, 'content-type': 'application/grpc', 'grpc-status': '12', 'grpc-message': 'unknown service' }, { endStream: true }); return; }
    const pkg = `grpc.reflection.${version}`;
    const rs = buildSchema({ 'reflection.proto': proto(pkg) });
    const parser = new MessageParser();
    const file = encodeFileDescriptor(schema, 'shop.proto');
    respond();
    const out = (json) => stream.write(frameMessage(encodeMessage(rs, `${pkg}.ServerReflectionResponse`, json)));
    stream.on('data', (chunk) => {
      for (const payload of parser.push(chunk)) {
        const request = decodeMessage(rs, `${pkg}.ServerReflectionRequest`, payload);
        if (request.listServices !== undefined) out({ listServicesResponse: { service: [{ name: 'demo.v1.Shop' }, { name: `${pkg}.ServerReflection` }] } });
        else if (request.fileContainingSymbol && /^demo\.v1\./.test(request.fileContainingSymbol)) out({ fileDescriptorResponse: { fileDescriptorProto: [file.toString('base64')] } });
        else if (request.fileByFilename === 'shop.proto') out({ fileDescriptorResponse: { fileDescriptorProto: [file.toString('base64')] } });
        else out({ errorResponse: { errorCode: 5, errorMessage: `not found: ${request.fileContainingSymbol || request.fileByFilename}` } });
      }
    });
    stream.on('end', () => finishWith(0));
  };
}

function start({ reflection } = {}) {
  const schema = buildSchema({ 'shop.proto': PROTO });
  const requests = [];     // { path, headers, messages: [json] } for every call
  const timers = new Set();
  const server = http2.createServer();
  const sessions = new Set();
  server.on('session', (s) => { sessions.add(s); s.on('close', () => sessions.delete(s)); s.on('error', () => {}); });

  server.on('stream', (stream, headers) => {
    const call = { path: headers[':path'], headers, messages: [], cancelled: false };
    requests.push(call);
    stream.on('error', () => {}); stream.on('close', () => { call.cancelled = !stream.writableEnded; });
    const [, service, method] = /^\/([^/]+)\/([^/]+)$/.exec(call.path) || [];
    const parser = new MessageParser({ maxMessageBytes: 16 * 1024 * 1024 });
    const fixtureService = schema.services['demo.v1.Shop'];
    const rpc = service === 'demo.v1.Shop' && fixtureService.methods.find((m) => m.name === method);
    const isReflection = reflection && /ServerReflection/.test(call.path);
    if (!rpc && !isReflection) { stream.respond({ ':status': 200, 'content-type': 'application/grpc', 'grpc-status': '12', 'grpc-message': encodeURIComponent(`unknown method ${call.path}`) }, { endStream: true }); return; }
    const reply = (type, json) => stream.write(frameMessage(encodeMessage(schema, type, json)));
    const respond = () => stream.respond({ ':status': 200, 'content-type': 'application/grpc', 'x-fixture': 'yes' }, { waitForTrailers: true });
    const later = (ms, fn) => { const t = setTimeout(() => { timers.delete(t); fn(); }, ms); timers.add(t); return t; };
    const finishWith = (code, message, extra) => {
      stream.once('wantTrailers', () => stream.sendTrailers({ 'grpc-status': String(code), ...(message ? { 'grpc-message': encodeURIComponent(message) } : {}), ...extra }));
      stream.end();
    };
    if (isReflection) { reflection(stream, headers, { respond, finishWith, requests: call }); return; }
    const opts = { waitForTrailers: true };
    stream.on('data', (chunk) => {
      let payloads;
      try { payloads = parser.push(chunk); } catch { return; }
      for (const payload of payloads) {
        const message = decodeMessage(schema, rpc.input, payload);
        call.messages.push(message);
        if (method === 'Chat') { if (!stream.headersSent) respond(); reply('demo.v1.Item', { ...message, name: String(message.name || '').toUpperCase() }); }
      }
    });
    stream.on('end', () => {
      const first = call.messages[0] || {};
      const begin = () => stream.respond({ ':status': 200, 'content-type': 'application/grpc', 'x-fixture': 'yes' }, opts);
      if (method === 'GetItem') {
        const item = ITEMS[first.id];
        begin();
        if (!item) return finishWith(5, `no item with id ${first.id}`);
        reply('demo.v1.Item', item); return finishWith(0);
      }
      if (method === 'DeleteItem') { begin(); reply('demo.v1.Item', { id: first.id, name: 'deleted' }); return finishWith(0); }
      if (method === 'ListItems') {
        begin();
        const list = Object.values(ITEMS);
        let i = 0;
        const t = setInterval(() => {
          if (stream.destroyed || stream.closed) { clearInterval(t); return; }
          if (i < list.length) { reply('demo.v1.Item', list[i]); i += 1; } else { clearInterval(t); finishWith(0); }
        }, 15);
        timers.add(t); return undefined;
      }
      if (method === 'PutItems') { begin(); reply('demo.v1.Summary', { received: call.messages.length, names: call.messages.map((m) => m.name).join(',') }); return finishWith(0); }
      if (method === 'Chat') { if (!stream.headersSent) stream.respond({ ':status': 200, 'content-type': 'application/grpc' }, opts); return finishWith(0); }
      if (method === 'SlowCall') { begin(); later(3000, () => { if (!stream.destroyed && !stream.closed) { reply('demo.v1.Item', { id: 'late' }); finishWith(0); } }); return undefined; }
      if (method === 'BigItems') { begin(); reply('demo.v1.Item', { id: 'big', name: 'x'.repeat(3 * 1024 * 1024) }); return finishWith(0); }
      return finishWith(12, 'not implemented');
    });
  });

  return listen(server).then((r) => ({
    ...r, requests, schema,
    close: () => { timers.forEach((t) => { clearTimeout(t); clearInterval(t); }); sessions.forEach((s) => s.destroy()); return r.close(); },
  }));
}

module.exports = { start, reflectionService, PROTO, ITEMS };
if (require.main === module) runStandalone(start);
