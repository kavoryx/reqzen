// Split from main.js (step S03). IPC handlers and helpers for this area. Shared state and cross-area helpers live on `ctx`.

module.exports = function register(ctx) {
  const { AppError } = require('../errors/AppError');
  const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session } = require('electron');
  const fs = require('fs');
  const path = require('path');
  const crypto = require('crypto');
  const runCore = require('../runCore');
  const transport = require('../httpRun');
  const aiRedaction = require('../aiRedaction');
  const protocols = require('../protocols');
  const pagination = require('../graphql/pagination');
  // In-flight runs by id, so the page can cancel one.
  const activeRuns = new Map();
  if (ctx.activity) ctx.activity.watch('requests', () => activeRuns.size);
  const confirmations = require('../confirmations');
  const variables = require('../variables');
  const requestHistory = require('../requestHistory');
  const responseMappings = require('../responseMappings');
  const requestBody = require('../requestBody');


  const storage = require('../storage');
  const retryPolicy = require('../run/retry');
  const captureRules = require('../run/capture');
  const { substituteRun, usesDynamicValues } = require('../run/substitute');

  const requestFileContentType = (fileName) => {
    const extension = path.extname(fileName).toLowerCase();
    return {
      '.json': 'application/json',
      '.xml': 'application/xml',
      '.txt': 'text/plain; charset=utf-8',
      '.html': 'text/html; charset=utf-8',
      '.htm': 'text/html; charset=utf-8',
      '.csv': 'text/csv; charset=utf-8',
      '.pdf': 'application/pdf',
      '.png': 'image/png',
      '.jpg': 'image/jpeg',
      '.jpeg': 'image/jpeg',
      '.gif': 'image/gif',
      '.svg': 'image/svg+xml',
      '.zip': 'application/zip',
    }[extension] || 'application/octet-stream';
  };

  ipcMain.handle('request:cancel', (_event, input) => {
    const controller = input && activeRuns.get(input.runId);
    if (!controller) return { ok: false };
    controller.abort();
    return { ok: true };
  });

  ipcMain.handle('request:filePick', async () => {
    const picked = await dialog.showOpenDialog({ properties: ['openFile'] });
    if (picked.canceled || !picked.filePaths[0]) return { ok: false, cancelled: true };
    try {
      const filePath = picked.filePaths[0];
      const stat = fs.statSync(filePath);
      if (!stat.isFile()) return { ok: false, problems: ['Choose a regular file.'] };
      const id = `file:${crypto.randomUUID()}`;
      const name = path.basename(filePath);
      ctx.pickedRequestFiles.set(id, { path: filePath, name, size: stat.size, contentType: requestFileContentType(name) });
      if (ctx.pickedRequestFiles.size > 50) ctx.pickedRequestFiles.delete(ctx.pickedRequestFiles.keys().next().value);
      return { ok: true, id, name, size: stat.size, contentType: requestFileContentType(name) };
    } catch (error) {
      return { ok: false, problems: [error instanceof Error ? error.message : 'The file could not be selected.'] };
    }
  });

  // Sends one request. The page supplies the built request and the token; the main process checks everything first.
  // The whole send pipeline (policy, confirmations, classification, history). Other handlers that must send a request go through here
  // too, so there is one guarded path. `internal.noHistory` is for requests the app makes on the user's behalf (never set by the page).
  const executeRun = async (run, internal = {}) => {
    aiRedaction.registerSensitiveValues(run);
    aiRedaction.registerSecret(run && run.token, 1);
    const operation = run && run.operation ? run.operation : null;
    // The protocol of this operation (REST or GraphQL) decides how it is described, classified and sent; the rest of the pipeline is shared.
    const handler = protocols.handlerFor(operation);
    const runWorkspaceId = ctx.activeSnapshotId;
    let effectiveHeaders = (run && run.headers) || {};
    let bodyPreview = typeof (run && run.body) === 'string' ? run.body : '';
    let bodyMetadata = { mode: 'none', size: 0 };
    const historyInput = (result, outcome) => ({
      workspaceId: runWorkspaceId,
      environmentName: run && run.environmentName,
      operation: {
        operationId: operation && operation.operationId,
        serviceId: operation && operation.serviceId,
        serviceName: operation && operation.serviceName,
        contractVersion: operation && operation.contractVersion,
        method: run && run.method,
        path: operation && operation.pathTemplate,
        summary: operation && operation.summary,
        ...handler.describeOperation(operation, run && run.body),
      },
      request: {
        method: run && run.method,
        url: run && run.url,
        headers: effectiveHeaders,
        body: bodyPreview,
        draft: run && run.draft,
        bodyMetadata,
      },
      response: {
        status: result.status,
        headers: result.headers,
        body: typeof result.body === 'string' ? result.body : result.body == null ? '' : JSON.stringify(result.body),
        durationMs: result.durationMs,
        sizeBytes: typeof result.body === 'string' ? Buffer.byteLength(result.body, 'utf8') : Buffer.byteLength(JSON.stringify(result.body ?? ''), 'utf8'),
        problems: result.problems,
      },
      outcome,
      resultClass: result.resultClass,
    });
    // The class is added to every result; it never changes the existing fields.
    const withClass = (result, outcome) => {
      const reason = (result.problems || [])[0];
      const events = outcome === 'validation-error' ? [{ type: 'error', kind: 'policy', message: reason }]
        : result.ok === false ? [{ type: 'error', kind: 'network', message: reason }]
          : [{ type: 'message', response: { status: result.status, headers: result.headers, body: result.body } }];
      const verdict = handler.classifyResult(events);
      return { ...result, resultClass: verdict.class, resultReasons: verdict.reasons };
    };
    const rememberRun = (rawResult, outcome) => {
      // A failed run names its explanation in the help catalogue, so the page can offer "Why is this happening?".
      const coded = rawResult && rawResult.ok === false && !rawResult.code
        ? { ...rawResult, ...(outcome === 'validation-error' ? { code: 'E_POLICY_BLOCKED' } : outcome === 'network-error' ? { code: 'E_NETWORK' } : {}) }
        : rawResult;
      const result = withClass(coded, outcome);
      if (internal.noHistory) return result;
      if (!ctx.historyStore) return { ...result, historyWarning: 'Request history is unavailable.' };
      try {
        const entry = ctx.historyStore.add(historyInput(result, outcome), aiRedaction.redact);
        const hidden = ctx.readRecentHidden();
        const key = ctx.recentKey(entry);
        if (hidden.includes(key)) ctx.saveRecentHidden(hidden.filter((item) => item !== key));
        return { ...result, historyId: entry.id };
      } catch (error) {
        console.error('Could not save request history:', error);
        return { ...result, historyWarning: 'The request completed, but its history could not be saved.' };
      }
    };
    const envForRun = ctx.currentView().environments.find((e) => e.environmentId === (run && run.environmentId));
    const confirmRequired = envForRun ? confirmations.requiredFor(ctx.savedConfirmations(), envForRun, handler.confirmationMethod(operation, run && run.method, run && run.body)) : true;
    // A request's own scripts run in a sandbox around the send. A script's send() comes back here with `fromScript` set, so it is checked like
    // any other request but never runs scripts of its own.
    // A request that uses an OAuth token type gets a fresh token here when the old one is about to expire. The send never opens a browser.
    let oauthUpdate = null;
    if (ctx.oauth && run && run.oauthTokenTypeId && !run.noAuth && envForRun) {
      const type = ctx.savedTokenTypes().find((t) => t.id === run.oauthTokenTypeId && t.mode === 'oauth');
      if (type && ctx.oauth.status(type.id, envForRun.environmentId).signedIn) {
        try {
          const got = await ctx.oauth.getToken({ type, environmentId: envForRun.environmentId, interactive: false, emit: () => {} });
          aiRedaction.registerSecret(got.token, 1);
          run = { ...run, token: got.token };
          if (got.how === 'refreshed') oauthUpdate = { oauthToken: got.token, ...(got.expiresAt > 0 ? { oauthExpiresAt: got.expiresAt } : {}) };
        } catch (error) {
          return rememberRun({ ok: false, problems: [error && error.message ? error.message : 'The sign-in could not be refreshed.'], status: null, durationMs: 0, headers: {}, body: '' }, 'validation-error');
        }
      }
    }
    const scriptReport = {};
    if (ctx.scriptHooks && !internal.fromScript) {
      const before = await ctx.scriptHooks.before(run);
      if (before.problems) return rememberRun({ ok: false, problems: before.problems, status: null, durationMs: 0, headers: {}, body: '', script: { pre: before.report } }, 'validation-error');
      if (before.skipped) return { ok: true, skipped: true, status: null, durationMs: 0, headers: {}, body: '', script: { pre: before.report } };
      run = before.run;
      if (before.report) scriptReport.pre = before.report;
    }
    const runForScripts = run;
    // {{$uuid}}, {{$capture.NAME}} and the like are filled in here, in the main process, so a secret capture never reaches the window.
    if (ctx.runVariableOptions && usesDynamicValues(run)) {
      const substituted = substituteRun(run, ctx.runVariableOptions(run && run.environmentId));
      if (substituted.problems.length) return rememberRun({ ok: false, problems: substituted.problems, status: null, durationMs: 0, headers: {}, body: '' }, 'validation-error');
      substituted.secrets.forEach((value) => aiRedaction.registerSecret(value, 1));
      run = substituted.run;
    }
    // Request authentication (Basic, Digest, API key, AWS Signature V4): checked here, applied to the final request when it is sent.
    let signing = null;
    if (run && run.signing) {
      const requestAuth = require('../auth');
      const problems = requestAuth.checkAuth(run.signing);
      if (problems.length) return rememberRun({ ok: false, problems, status: null, durationMs: 0, headers: {}, body: '' }, 'validation-error');
      signing = run.signing;
      requestAuth.secretsOf(signing).forEach((value) => aiRedaction.registerSecret(value, 4));
      // A request authenticated this way does not also carry the access-token box.
      run = { ...run, noAuth: true };
    }
    const prepared = await runCore.prepareRun(run, {
      view: ctx.currentView(),
      confirmRequired,
      resolveFile: async (id) => {
        const selected = ctx.pickedRequestFiles.get(id);
        if (!selected) throw new AppError('E_FILE_UNAVAILABLE', { message: 'The selected file is no longer available. Choose it again.' });
        const stat = await fs.promises.stat(selected.path);
        if (!stat.isFile()) throw new AppError('E_FILE_NOT_REGULAR', { message: 'The selected file is no longer a regular file.' });
        if (stat.size > requestBody.MAX_FILE_BYTES) throw new AppError('E_FILE_TOO_LARGE', { message: 'The selected file is larger than 8 MB.' });
        const buffer = await fs.promises.readFile(selected.path);
        return { buffer, name: selected.name, size: buffer.length, contentType: selected.contentType };
      },
    });
    effectiveHeaders = prepared.effectiveHeaders;
    bodyPreview = prepared.bodyPreview;
    bodyMetadata = prepared.bodyMetadata;
    if (!prepared.ok) return rememberRun({ ok: false, problems: prepared.problems, status: null, durationMs: 0, headers: {}, body: '' }, 'validation-error');
    const { serialized, production } = prepared;
    const started = Date.now();
    const controller = new AbortController();
    const runId = typeof (run && run.runId) === 'string' ? run.runId : '';
    if (runId) activeRuns.set(runId, controller);
    // The environment's own cookies; they never leave the main process and are masked everywhere they could be echoed.
    const cookieHeader = ctx.cookieJar && run && run.environmentId ? ctx.cookieJar.header(run.environmentId, run.url) : '';
    if (cookieHeader) cookieHeader.split('; ').forEach((pair) => aiRedaction.registerSecret(pair.slice(pair.indexOf('=') + 1), 8));
    try {
      const sendBody = runCore.createSender(run, prepared, { environment: envForRun, networkExtras: envForRun && ctx.network ? await ctx.network.forRequest(envForRun, run.url) : {}, timeoutMs: retryPolicy.readPolicy(run).timeoutMs, cookie: cookieHeader, signing, signal: controller.signal, transport, slashFallback: Boolean(operation && operation.protocol === 'graphql') });
      // The handler sends through the guarded transport only. `sendBody` already holds the final request (headers, cookies, signing), so the
      // transport hands over the prepared body and the request object tells the handler what is being sent.
      const guarded = { send: (request) => sendBody(request.body) };
      const sentRequest = { method: run.method, url: run.url, headers: prepared.effectiveHeaders, body: serialized.body };
      const attempt = await retryPolicy.sendWithRetry(() => protocols.sendOnce(handler, sentRequest, { transport: guarded, signal: controller.signal }), { method: run.method, policy: run, signal: controller.signal });
      let res = attempt.response;
      const retries = attempt.retries;
      if (ctx.cookieJar && run && run.environmentId && res.setCookies && res.setCookies.length) {
        ctx.cookieJar.store(run.environmentId, run.url, res.setCookies).forEach((value) => aiRedaction.registerSecret(value, 8));
      }
      let paging = null;
      const descriptor = operation && operation.protocol === 'graphql' && run.paginate ? pagination.validateDescriptor(run.paginate) : null;
      if (descriptor) {
        let payload = null;
        try { payload = JSON.parse(serialized.body); } catch { payload = null; }
        if (payload && typeof payload === 'object') {
          try {
            const collected = await pagination.collectPages({ descriptor, firstResponse: res, payload, sendPage: sendBody, isCancelled: () => controller.signal.aborted });
            res = collected.response;
            paging = { pages: collected.pages, stoppedBecause: collected.stoppedBecause, max: pagination.MAX_PAGES };
          } catch (error) {
            if (!error || !error.partial) throw error;
            res = error.partial.response;
            paging = { pages: error.partial.pages, stoppedBecause: 'error', max: pagination.MAX_PAGES, message: error.message };
          }
        }
      }
      const result = { ...runCore.finishResponse(res, run, { operation, effectiveHeaders, production, started }), ...(oauthUpdate || {}), ...(paging ? { pagination: paging } : {}), ...(retries.length ? { retries } : {}) };
      if (signing) {
        // A server that echoes the credential back never shows it in the response.
        const hide = require('../auth').secretsOf(signing);
        const mask = (text) => hide.reduce((out, secret) => out.split(secret).join('••••'), String(text ?? ''));
        result.body = mask(result.body);
        result.headers = Object.fromEntries(Object.entries(result.headers || {}).map(([name, value]) => [name, mask(value)]));
        if (result.large && result.large.tail) result.large = { ...result.large, tail: mask(result.large.tail) };
      }
      if (ctx.captures && ctx.captureRulesFile) {
        try {
          const applied = captureRules.applyRules(captureRules.loadRules(ctx.captureRulesFile, storage), { status: res.status, headers: res.headers, body: res.body },
            { operationId: operation && operation.operationId, environmentId: run && run.environmentId });
          if (applied.captured.length) ctx.captures.put(applied.captured);
          // A secret value is masked wherever this response is shown or saved, and never searched for in other places.
          for (const item of applied.captured.filter((c) => c.secret && c.value.length >= 4)) {
            aiRedaction.registerSecret(item.value, 4);
            const mask = (text) => typeof text === 'string' ? text.split(item.value).join('[REDACTED]') : text;
            result.body = mask(result.body);
            if (result.headers) result.headers = Object.fromEntries(Object.entries(result.headers).map(([k, v]) => [k, mask(v)]));
            if (result.large) result.large = { ...result.large, tail: mask(result.large.tail) };
          }
          // Names only: a captured value is never put in the result.
          if (applied.captured.length || applied.errors.length) result.captures = { names: applied.captured.map((item) => item.name), errors: applied.errors };
        } catch (error) {
          console.error('Could not apply capture rules:', error);
        }
      }
      if (ctx.scriptHooks && !internal.fromScript) {
        try {
          const afterReport = await ctx.scriptHooks.after(runForScripts, result);
          if (afterReport) scriptReport.post = afterReport;
        } catch (error) {
          console.error('Could not run the script after the response:', error);
        }
      }
      if (scriptReport.pre || scriptReport.post) result.script = scriptReport;
      if (res.status >= 200 && res.status < 300 && ctx.responseMappingsFile && ctx.variablesFile) {
        try {
          const mappings = responseMappings.load(ctx.responseMappingsFile);
          const relevant = mappings.some((item) => item.workspaceId === runWorkspaceId
            && item.operationId === operation?.operationId && item.environmentId === envForRun?.environmentId);
          if (relevant) {
            const currentVariables = ctx.savedVariables();
            const updated = responseMappings.update(mappings, currentVariables, {
              workspaceId: runWorkspaceId,
              operationId: operation.operationId,
              environmentId: envForRun.environmentId,
              body: requestHistory.sanitizeBody(result.body, aiRedaction.redact),
            });
            const affected = mappings.filter((item) => item.workspaceId === runWorkspaceId
              && item.operationId === operation.operationId && item.environmentId === envForRun.environmentId);
            for (const item of affected) ctx.failedResponseMappings.set(item.id, 'The latest response update did not finish.');
            responseMappings.save(ctx.responseMappingsFile, mappings.map((item) => ctx.failedResponseMappings.has(item.id)
              ? { ...item, lastError: ctx.failedResponseMappings.get(item.id) } : item));
            if (JSON.stringify(updated.variables) !== JSON.stringify(currentVariables)) variables.save(ctx.variablesFile, updated.variables);
            responseMappings.save(ctx.responseMappingsFile, updated.mappings);
            for (const item of affected) ctx.failedResponseMappings.delete(item.id);
            if (updated.warnings.length) result.mappingWarnings = updated.warnings;
          }
        } catch (error) {
          console.error('Could not update response variables:', error);
          result.mappingWarnings = ['Response variables could not be updated. Check the application logs.'];
        }
      }
      return rememberRun(result, res.status >= 200 && res.status < 300 ? 'success' : 'http-error');
    } catch (e) {
      return rememberRun({
        ok: false,
        ...(e && e.cancelled ? { cancelled: true } : {}),
        problems: [e instanceof Error ? e.message : 'The request failed.'],
        ...(e && Array.isArray(e.retries) && e.retries.length ? { retries: e.retries } : {}),
        status: null,
        durationMs: Date.now() - started,
        headers: {},
        body: '',
      }, 'network-error');
    } finally {
      if (runId) activeRuns.delete(runId);
    }
  };
  ctx.executeRun = executeRun;
  ctx.cancelRun = (runId) => { const controller = activeRuns.get(runId); if (controller) controller.abort(); };
  // A request shows progress while it runs, and notifies only when it was long enough that the user has likely looked away.
  const LONG_REQUEST_MS = 8000;
  ipcMain.handle('request:run', async (_event, run) => {
    const integration = ctx.integration;
    if (!integration) return executeRun(run);
    const id = `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    integration.progress.start(id);
    try {
      const result = await executeRun(run);
      if (result && !result.cancelled && Number(result.durationMs) >= LONG_REQUEST_MS) integration.notifier.notify('run', result.ok !== false);
      return result;
    } finally {
      integration.progress.finish(id);
    }
  });
};
