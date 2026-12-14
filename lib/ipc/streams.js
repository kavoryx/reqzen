// Streams IPC (steps S62 and S63): WebSocket, Server-Sent Events and gRPC, behind the `protocols` flag. Thin: the connection rules are in
// lib/streams/* and lib/grpc/*, and the request rules are the same checkRun every other request passes. Opening a stream is a read for
// WebSocket and events; for gRPC the call's class decides (a name that starts with Get or List reads, anything else writes, and the user can
// change that). Every WebSocket message sent is a write. A stream always has Stop and a maximum duration.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const aiRedaction = require('../aiRedaction');
const { checkRun, scrubToken } = require('../runPolicy');
const confirmations = require('../confirmations');
const { requestHeaders } = require('../httpRun');
const { httpEquivalent } = require('../streams/connect');
const { createStreamSessions } = require('../streams/sessions');
const grpcProto = require('../grpc/proto');
const grpcCatalog = require('../grpc/catalog');
const { checkMetadata } = require('../grpc/status');
const subscriptions = require('../protocols/graphql-subscriptions');

const OFF = { ok: false, problems: ['Streams are turned off.'] };
const SCHEMES = { websocket: ['ws:', 'wss:'], sse: ['http:', 'https:'], grpc: ['http:', 'https:'], subscription: ['ws:', 'wss:', 'http:', 'https:'] };
const MAX_QUERY_BYTES = 200 * 1024;
const MAX_SCHEMAS = 5;
const MAX_PROTO_FILES = 20;
const MAX_PROTO_BYTES = 2 * 1024 * 1024;

module.exports = function register(ctx) {
  const { ipcMain, dialog, app } = require('electron');
  const enabled = () => !ctx.flags || ctx.flags.isEnabled('protocols');
  // What a server echoes back is masked: every secret the app knows about is replaced before the page reads an event.
  const sessions = createStreamSessions({ redact: (text) => aiRedaction.redact(text) });
  ctx.streams = sessions;
  if (ctx.activity) ctx.activity.watch('streams', () => sessions.list().filter((x) => x.state !== 'closed').length);
  const schemas = new Map();   // loaded .proto or reflected schemas, newest last
  if (app && typeof app.on === 'function') app.on('before-quit', () => sessions.closeAll());

  const keepSchema = (schema, source) => {
    const id = `schema-${crypto.randomUUID()}`;
    schemas.set(id, { schema, source });
    while (schemas.size > MAX_SCHEMAS) schemas.delete(schemas.keys().next().value);
    return id;
  };
  const schemaReply = (schema, source) => {
    const catalog = grpcCatalog.describe(schema);
    if (!catalog.services.length) return { ok: false, problems: ['No service was found.', ...catalog.problems].slice(0, 6) };
    return { ok: true, schemaId: keepSchema(schema, source), source, services: catalog.services, problems: catalog.problems };
  };

  /** The environment, the policy and the headers for one target, after the same checks every request passes. */
  const guard = async (input, { method, headers, url, body }) => {
    const view = ctx.currentView();
    const env = view.environments.find((e) => e.environmentId === String((input && input.environmentId) || ''));
    const run = {
      url: httpEquivalent(url).href, method, headers, body: body ?? null, token: typeof input.token === 'string' ? input.token : '', noAuth: input.noAuth === true,
      environmentId: input.environmentId, environmentName: input.environmentName,
      confirmRequired: env ? confirmations.requiredFor(ctx.savedConfirmations(), env, method) : true,
      confirmEnvironment: input.confirmEnvironment, confirmInsecure: input.confirmInsecure === true,
    };
    aiRedaction.registerSensitiveValues(run);
    aiRedaction.registerSecret(run.token, 1);
    const { problems } = checkRun(view, run, null);
    if (problems.length) return { problems };
    const policy = { origin: env.baseUrl, allowPrivate: true, allowInvalidCertificate: env.allowInvalidCertificate === true, ...(ctx.network ? await ctx.network.forRequest(env, run.url) : {}) };
    return { env, run, policy };
  };
  const bearer = (input) => (input.noAuth === true || typeof input.token !== 'string' || !input.token.trim() ? {} : { authorization: `Bearer ${input.token}` });

  // Asked once by the page to know whether to show the Streams button.
  ipcMain.handle('stream:status', () => ({ ok: true, enabled: enabled() }));

  ipcMain.handle('stream:open', async (_event, input) => {
    if (!enabled()) return OFF;
    const protocol = input && input.protocol;
    if (!SCHEMES[protocol]) return { ok: false, problems: ['Choose WebSocket, Server-Sent Events, gRPC or a GraphQL subscription.'] };
    let url;
    try { url = new URL(input.url); } catch { return { ok: false, problems: ['The address is not valid.'] }; }
    if (!SCHEMES[protocol].includes(url.protocol)) return { ok: false, problems: [`The address must start with ${SCHEMES[protocol].join(' or ').replace(/:/g, '://')}.`] };
    const headers = input.headers && typeof input.headers === 'object' ? input.headers : {};
    const limits = { maxDurationMs: input.maxDurationMs, bufferEvents: input.bufferEvents };
    try {
      if (protocol === 'grpc') {
        const kept = schemas.get(input.schemaId);
        if (!kept) return { ok: false, problems: ['Load a .proto file or use reflection first.'] };
        const service = kept.schema.services[input.service];
        const rpc = service && service.methods.find((m) => m.name === input.rpc);
        if (!rpc) return { ok: false, problems: ['Choose a method from the loaded schema.'] };
        const callClass = input.callClass === 'read' ? 'read' : 'write';
        let message = null;
        if (!rpc.clientStreaming || (input.message && String(input.message).trim())) {
          try { message = JSON.parse(String(input.message || '{}')); } catch { return { ok: false, problems: ['The request message is not valid JSON.'] }; }
        }
        let metadata;
        try { metadata = checkMetadata({ ...bearer(input), ...(input.metadata || {}) }); } catch (error) { return { ok: false, problems: [error.message] }; }
        // The method (read or write) decides the confirmation, and every metadata value counts as a possible credential.
        const guarded = await guard(input, { method: callClass === 'write' ? 'POST' : 'GET', headers: Object.fromEntries(Object.keys(metadata).filter((k) => k !== 'authorization' || !bearer(input).authorization).map((k) => [k, metadata[k]])), url: url.href, body: message === null ? null : JSON.stringify(message) });
        if (guarded.problems) return { ok: false, problems: guarded.problems };
        const opened = sessions.open({
          protocol, url: url.origin, policy: guarded.policy, schema: kept.schema, limits,
          inputs: { service: input.service, rpc: input.rpc, callClass, metadata, deadlineMs: input.deadlineMs, messages: message === null ? [] : [message] },
          context: { environmentId: guarded.env.environmentId, environmentName: guarded.env.name, token: guarded.run.token },
        });
        return { ok: true, id: opened.id, protocol, limits: opened.limits };
      }
      if (protocol === 'subscription') {
        const transport = input.transport === 'sse' ? 'sse' : 'websocket';
        const query = typeof input.query === 'string' ? input.query : '';
        if (!query.trim() || Buffer.byteLength(query) > MAX_QUERY_BYTES) return { ok: false, problems: ['Enter a subscription (up to 200 KB).'] };
        if (!subscriptions.isSubscriptionDocument(query)) return { ok: false, problems: ['Only a subscription can be started here. A query or a mutation is sent from the request builder, not as a stream.'] };
        let variables = input.variables ?? {};
        if (typeof variables === 'string') { try { variables = variables.trim() ? JSON.parse(variables) : {}; } catch { return { ok: false, problems: ['The variables are not valid JSON.'] }; } }
        if (!variables || typeof variables !== 'object' || Array.isArray(variables) || Buffer.byteLength(JSON.stringify(variables)) > MAX_QUERY_BYTES) return { ok: false, problems: ['The variables must be a JSON object under 200 KB.'] };
        const connectionParams = input.connectionParams && typeof input.connectionParams === 'object' && !Array.isArray(input.connectionParams) ? input.connectionParams : {};
        const paramNames = Object.keys(connectionParams);
        if (paramNames.length > 20 || paramNames.some((k) => typeof connectionParams[k] !== 'string' || connectionParams[k].length > 4000)) return { ok: false, problems: ['Connection parameters are at most 20 text values.'] };
        // The page's scheme is only a hint: the WebSocket form uses ws(s), the event-stream form uses http(s).
        if (transport === 'websocket') url.protocol = url.protocol === 'http:' ? 'ws:' : url.protocol === 'https:' ? 'wss:' : url.protocol;
        else url.protocol = url.protocol === 'ws:' ? 'http:' : url.protocol === 'wss:' ? 'https:' : url.protocol;
        // Connection parameters usually carry a token, so they count as a credential for the plain-HTTP question (they are not sent as a header).
        const guarded = await guard(input, { method: 'GET', headers: { ...headers, ...(paramNames.length ? { 'x-auth-token': 'connection-parameters' } : {}) }, url: url.href });
        if (guarded.problems) return { ok: false, problems: guarded.problems };
        for (const key of paramNames) aiRedaction.registerSecret(connectionParams[key], 1);
        const opened = sessions.open({
          protocol, url: url.href, headers: requestHeaders(headers, guarded.run.token, guarded.run.noAuth), policy: guarded.policy, limits,
          inputs: { transport, query, variables, operationName: typeof input.operationName === 'string' ? input.operationName.slice(0, 200) : '', connectionParams },
          context: { environmentId: guarded.env.environmentId, environmentName: guarded.env.name, token: guarded.run.token },
        });
        return { ok: true, id: opened.id, protocol, transport, limits: opened.limits };
      }
      const guarded = await guard(input, { method: 'GET', headers, url: url.href });
      if (guarded.problems) return { ok: false, problems: guarded.problems };
      const opened = sessions.open({
        protocol, url: url.href, headers: requestHeaders(headers, guarded.run.token, guarded.run.noAuth), policy: guarded.policy, reconnect: input.reconnect === true,
        lastEventId: typeof input.lastEventId === 'string' ? input.lastEventId : '', limits,
        context: { environmentId: guarded.env.environmentId, environmentName: guarded.env.name, token: guarded.run.token },
      });
      return { ok: true, id: opened.id, protocol, limits: opened.limits };
    } catch (error) {
      return { ok: false, problems: [error && error.message ? error.message : 'The stream could not be opened.'] };
    }
  });

  ipcMain.handle('stream:send', async (_event, input) => {
    if (!enabled()) return OFF;
    const session = sessions.get(input && input.id);
    if (!session) return { ok: false, problems: ['That stream is not open any more.'] };
    if (session.protocol === 'sse') return { ok: false, problems: ['An event stream only receives.'] };
    if (session.protocol === 'subscription') return { ok: false, problems: ['A subscription only receives.'] };
    if (session.protocol === 'websocket') {
      const view = ctx.currentView();
      const env = view.environments.find((e) => e.environmentId === session.context.environmentId);
      if (!env || !env.enabled) return { ok: false, problems: ['The environment of this stream is not available.'] };
      // A message sent is a write: the environment's write rule applies, including typing the name on a protected environment.
      if (confirmations.requiredFor(ctx.savedConfirmations(), env, 'POST') && input.confirmEnvironment !== env.name) {
        return { ok: false, problems: [`Type the environment name exactly to confirm: ${env.name}.`], needsConfirmation: true };
      }
    }
    // A gRPC call was confirmed when it was opened; more messages on it need nothing more.
    aiRedaction.registerSensitiveValues({ body: input.data });
    try {
      const sent = await sessions.send(session.id, { data: String(input.data ?? ''), binary: input.binary === true });
      return { ok: true, size: sent.size };
    } catch (error) {
      return { ok: false, problems: [error && error.message ? error.message : 'The message could not be sent.'] };
    }
  });

  ipcMain.handle('stream:end', (_event, id) => (sessions.end(id) ? { ok: true } : { ok: false, problems: ['That call cannot be finished now.'] }));
  ipcMain.handle('stream:stop', (_event, id) => (sessions.stop(id) ? { ok: true } : { ok: false, problems: ['That stream is not open any more.'] }));

  ipcMain.handle('stream:poll', (_event, input) => {
    const polled = sessions.poll(input && input.id, input && input.since, input && input.limit);
    if (!polled) return { ok: false, gone: true, problems: ['That stream is not open any more.'] };
    const token = (sessions.get(input.id).context || {}).token;
    return { ok: true, ...polled, events: polled.events.map((e) => (typeof e.data === 'string' && token ? { ...e, data: scrubToken(e.data, token) } : e)) };
  });

  ipcMain.handle('stream:export', async (_event, input) => {
    const text = sessions.exportText(input && input.id, input && input.format);
    if (text === null) return { ok: false, problems: ['That stream is not open any more.'] };
    const asText = input.format === 'text';
    const choice = await dialog.showSaveDialog({ defaultPath: `reqzen-stream.${asText ? 'log' : 'ndjson'}`, filters: [{ name: asText ? 'Text' : 'JSON lines', extensions: [asText ? 'log' : 'ndjson'] }] });
    if (choice.canceled || !choice.filePath) return { ok: false, cancelled: true };
    fs.writeFileSync(choice.filePath, text, { mode: 0o600 });
    return { ok: true, events: text.split('\n').filter(Boolean).length };
  });

  ipcMain.handle('stream:release', (_event, id) => ({ ok: sessions.release(id) }));

  // ----- gRPC schemas: .proto text, .proto files, or the server's own reflection -----
  const buildFrom = (files, entries) => {
    try { return schemaReply(grpcProto.buildSchema(files, { entries }), 'proto'); } catch (error) { return { ok: false, problems: [error.message] }; }
  };

  ipcMain.handle('grpc:load', (_event, input) => {
    if (!enabled()) return OFF;
    const files = input && input.files && typeof input.files === 'object' ? input.files : {};
    const names = Object.keys(files);
    if (!names.length || names.length > MAX_PROTO_FILES) return { ok: false, problems: [`Give between 1 and ${MAX_PROTO_FILES} .proto files.`] };
    for (const name of names) if (typeof files[name] !== 'string' || Buffer.byteLength(files[name]) > MAX_PROTO_BYTES) return { ok: false, problems: [`${name} is not text or is larger than 2 MB.`] };
    return buildFrom(files, names);
  });

  ipcMain.handle('grpc:import', async () => {
    if (!enabled()) return OFF;
    const choice = await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'], filters: [{ name: 'Protocol Buffers', extensions: ['proto'] }] });
    if (choice.canceled || !choice.filePaths || !choice.filePaths.length) return { ok: false, cancelled: true };
    if (choice.filePaths.length > MAX_PROTO_FILES) return { ok: false, problems: [`Choose at most ${MAX_PROTO_FILES} files.`] };
    const files = {};
    try {
      for (const file of choice.filePaths) {
        const stat = fs.statSync(file);
        if (!stat.isFile() || stat.size > MAX_PROTO_BYTES) return { ok: false, problems: [`${path.basename(file)} is not a regular file under 2 MB.`] };
        files[path.basename(file)] = fs.readFileSync(file, 'utf8');
      }
    } catch (error) { return { ok: false, problems: [error.message] }; }
    // Imports are looked for next to the chosen files by their base name, which is how most projects lay them out.
    return buildFrom(files, Object.keys(files));
  });

  ipcMain.handle('grpc:reflect', async (_event, input) => {
    if (!enabled()) return OFF;
    let url;
    try { url = new URL(input.url); } catch { return { ok: false, problems: ['The address is not valid.'] }; }
    if (!SCHEMES.grpc.includes(url.protocol)) return { ok: false, problems: ['The address must start with http:// or https://.'] };
    let metadata;
    try { metadata = checkMetadata({ ...bearer(input), ...(input.metadata || {}) }); } catch (error) { return { ok: false, problems: [error.message] }; }
    // Reflection only reads, so it is checked as a GET.
    const guarded = await guard(input, { method: 'GET', headers: Object.fromEntries(Object.entries(metadata).filter(([k]) => k !== 'authorization' || !bearer(input).authorization)), url: url.href });
    if (guarded.problems) return { ok: false, problems: guarded.problems };
    try {
      const found = await require('../grpc/reflection').discover({ url: url.origin, policy: guarded.policy, metadata });
      return { ...schemaReply(found.schema, 'reflection'), version: found.version };
    } catch (error) {
      return { ok: false, problems: [error && error.message ? error.message : 'Reflection failed.'] };
    }
  });
};
