// Split from main.js (step S03). IPC handlers and helpers for this area. Shared state and cross-area helpers live on `ctx`.

module.exports = function register(ctx) {
  const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session } = require('electron');
  const fs = require('fs');
  const aiRedaction = require('../aiRedaction');
  const { send, requestHeaders } = require('../httpRun');
  const library = require('../library');
  const tokenFetch = require('../tokenFetch');
  const tokenTypes = require('../tokenTypes');


  // Token types (User, Support, Service, ...): one list for the app, run against any environment. Plus the workspace file.
  const savedTokenTypes = () => {
    const saved = ctx.tokenSourcesFile ? tokenTypes.load(ctx.tokenSourcesFile, ctx.secrets) : [];
    aiRedaction.registerSensitiveValues(saved);
    return saved;
  };
  const environmentNames = () => Object.fromEntries(ctx.currentView().environments.map((e) => [e.environmentId, e.name]));

  // The window never receives an OAuth client secret: it sees only whether one is saved.
  const forWindow = (types) => types.map((type) => {
    if (type.mode !== 'oauth' || !type.oauth) return type;
    const { clientSecret, ...oauth } = type.oauth;
    return { ...type, oauth: { ...oauth, hasClientSecret: Boolean(clientSecret) } };
  });
  const forgetSignIns = (typeId) => {
    if (!ctx.oauth) return;
    for (const env of ctx.currentView().environments) ctx.oauth.disconnect(typeId, env.environmentId);
    ctx.oauth.forgetType(typeId);
  };

  ipcMain.handle('tokenTypes:list', () => ({ types: forWindow(savedTokenTypes()) }));

  ipcMain.handle('tokenTypes:save', (_event, input) => {
    if (!ctx.tokenSourcesFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const types = savedTokenTypes();
    const id = input && typeof input.id === 'string' ? input.id : '';
    if (input && input.config === null) {
      forgetSignIns(id);
      return { ok: true, types: forWindow(tokenTypes.save(ctx.tokenSourcesFile, types.filter((t) => t.id !== id), ctx.secrets)) };
    }
    if (id && !types.some((t) => t.id === id)) return { ok: false, problems: ['That token type no longer exists.'] };
    const previous = id ? types.find((t) => t.id === id) : null;
    let config = input && input.config;
    // The form never shows the client secret, so leaving the field empty keeps the saved one.
    if (config && config.mode === 'oauth' && config.oauth && !config.oauth.clientSecret && previous && previous.mode === 'oauth' && previous.oauth && previous.oauth.clientSecret) {
      config = { ...config, oauth: { ...config.oauth, clientSecret: previous.oauth.clientSecret } };
    }
    const { problems, value } = tokenTypes.validateType(config, types, id || null);
    if (problems.length > 0) return { ok: false, problems };
    const saved = { id: id || tokenTypes.newTypeId(), ...value };
    aiRedaction.registerSensitiveValues(saved);
    const next = id ? types.map((t) => (t.id === id ? saved : t)) : [...types, saved];
    // A changed provider or client means the old sign-in no longer applies.
    if (previous && previous.mode === 'oauth' && (saved.mode !== 'oauth' || ['flow', 'tokenUrl', 'clientId'].some((k) => saved.oauth[k] !== previous.oauth[k]))) forgetSignIns(id);
    return { ok: true, types: forWindow(tokenTypes.save(ctx.tokenSourcesFile, next, ctx.secrets)) };
  });

  // Workspace: every collection, favourite and token type in one file. Token values only when the user asks for them.
  ipcMain.handle('workspace:export', async (_event, input) => {
    if (!ctx.libraryFile || !ctx.tokenSourcesFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const includeValues = input && input.includeValues === true;
    const values = {};
    for (const v of Array.isArray(input && input.values) ? input.values : []) {
      if (v && typeof v.environmentId === 'string' && typeof v.typeId === 'string' && typeof v.value === 'string') {
        values[`${v.environmentId}|${v.typeId}`] = v.value;
      }
    }
    const rows = tokenTypes.exportRows(savedTokenTypes(), environmentNames(), includeValues ? values : null);
    const content = tokenTypes.exportWorkspace(ctx.savedLibrary(), rows, includeValues);
    const picked = await dialog.showSaveDialog({
      defaultPath: library.fileNameFor('Reqzen workspace', '.workspace.json'),
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (picked.canceled || !picked.filePath) return { ok: false, problems: ['Export cancelled.'], cancelled: true };
    fs.writeFileSync(picked.filePath, JSON.stringify(content, null, 2), { mode: 0o600 });
    return { ok: true, path: picked.filePath, includesTokenValues: includeValues };
  });

  ipcMain.handle('workspace:import', async () => {
    if (!ctx.libraryFile || !ctx.tokenSourcesFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const picked = await dialog.showOpenDialog({ properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }] });
    if (picked.canceled || picked.filePaths.length === 0) return { ok: false, problems: ['Import cancelled.'], cancelled: true };
    let content;
    try {
      const stat = fs.statSync(picked.filePaths[0]);
      if (stat.size > 4 * 1024 * 1024) return { ok: false, problems: ['The file is larger than 4 MB.'] };
      content = fs.readFileSync(picked.filePaths[0], 'utf8');
    } catch {
      return { ok: false, problems: ['The file could not be read.'] };
    }
    const parsed = tokenTypes.parseWorkspace(content);
    if (!parsed.ok) return parsed;
    const current = ctx.savedLibrary();
    const keyOf = (i) => `${i.httpMethod} ${i.serviceName} ${i.contractVersion} ${i.pathTemplate}`;
    const favourites = [...current.favourites, ...parsed.favourites.filter((f) => !current.favourites.some((c) => keyOf(c) === keyOf(f)))];
    const collections = [...current.collections, ...parsed.collections.map((c) => ({ ...c, id: `col:${require('crypto').randomUUID()}` }))]
      .slice(0, library.MAX_COLLECTIONS);
    const nextLibrary = library.save(ctx.libraryFile, { favourites, collections });
    const envIdByName = Object.fromEntries(ctx.currentView().environments.map((e) => [e.name.toLowerCase(), e.environmentId]));
    const merged = tokenTypes.mergeRows(savedTokenTypes(), parsed.tokenRows, envIdByName);
    const savedTypes = tokenTypes.save(ctx.tokenSourcesFile, merged.types, ctx.secrets);
    return {
      ok: true,
      library: nextLibrary,
      types: forWindow(savedTypes),
      values: merged.applied,
      skipped: merged.skipped,
      includesTokenValues: parsed.includesTokenValues,
    };
  });

  // Runs one token call and returns what happened, including the real HTTP status, the error text and a redacted copy of
  // the request and response. Used by Run (fills the access token box) and Test (shows the result only).
  const SECRET_KEYS = 'access_token|refresh_token|id_token|token|client_secret|secret|password|api_key|apikey';
  const SECRET_FIELD = new RegExp(`(["']?(?:${SECRET_KEYS})["']?\\s*[:=]\\s*["']?)([^"'&\\s,}]+)`, 'gi');

  /** The secret parts of a Basic credential (the base64 text, the decoded pair, and the password part). */
  function basicSecrets(basic) {
    if (!basic) return [];
    const encoded = String(basic).replace(/^Basic\s+/i, '');
    const decoded = Buffer.from(encoded, 'base64').toString('utf8');
    const colon = decoded.indexOf(':');
    return [encoded, decoded, colon >= 0 ? decoded.slice(colon + 1) : ''];
  }

  /** Hides secret values in text before it is shown on screen. */
  function maskSecrets(text, secrets) {
    let out = String(text ?? '');
    for (const secret of secrets) {
      if (secret && secret.length >= 4) out = out.split(secret).join('••••');
    }
    return out.replace(SECRET_FIELD, '$1••••');
  }

  // An OAuth token type: sign in (or refresh) through the OAuth module. The window only gets the token, as with any token type.
  async function runOAuthCall(type, supplied, sender) {
    const view = ctx.currentView();
    const env = view.environments.find((e) => e.environmentId === supplied.environmentId);
    if (!env || !env.enabled) return { ok: false, stage: 'check', problems: ['Choose an environment that is turned on in this snapshot.'] };
    if (!ctx.oauth) return { ok: false, stage: 'check', problems: ['The app is not ready yet.'] };
    if (ctx.oauth.insecure(type).length > 0 && supplied.confirmInsecure !== true && env.trustPlainHttp !== true) {
      return { ok: false, stage: 'check', problems: ['Confirm sending authentication over unencrypted HTTP.'] };
    }
    const emit = (payload) => { try { if (sender && !sender.isDestroyed()) sender.send('oauth:prompt', { tokenTypeId: type.id, environmentId: env.environmentId, ...payload }); } catch { /* the window closed */ } };
    try {
      const got = await ctx.oauth.getToken({ type, environmentId: env.environmentId, emit });
      aiRedaction.registerSecret(got.token, 1);
      return {
        ok: true, status: 200, token: got.token, tokenLength: got.token.length, production: env.production === true,
        ...(got.expiresAt > 0 ? { expiresAt: got.expiresAt, expirySource: 'oauth' } : {}),
        signIn: got.how, responseExcerpt: '', requestSummary: `OAuth 2 (${type.oauth.flow === 'code' ? 'authorization code with PKCE' : type.oauth.flow === 'device' ? 'device code' : 'client credentials'}): ${got.how}`,
      };
    } catch (error) {
      return { ok: false, stage: 'oauth', code: error && error.code ? error.code : 'oauth_error', problems: [error && error.message ? error.message : 'The sign-in failed.'] };
    }
  }

  async function runTokenCall(input, sender) {
    aiRedaction.registerSensitiveValues(input);
    const view = ctx.currentView();
    const supplied = input && typeof input === 'object' ? input : {};
    const savedType = typeof supplied.tokenTypeId === 'string'
      ? savedTokenTypes().find((type) => type.id === supplied.tokenTypeId)
      : null;
    if (supplied.tokenTypeId && !savedType) return { ok: false, stage: 'check', problems: ['That token type is no longer available.'] };
    if (savedType && savedType.approved !== true) {
      return { ok: false, stage: 'check', problems: ['Review and save this imported token type before it can make requests.'] };
    }
    if (savedType && savedType.mode === 'oauth') return runOAuthCall(savedType, supplied, sender);
    const config = savedType ? { ...savedType, environmentId: supplied.environmentId, bearer: supplied.bearer,
      confirmWrite: supplied.confirmWrite, confirmInsecure: supplied.confirmInsecure, acceptIncomplete: supplied.acceptIncomplete }
      : supplied;
    const preview = !savedType && supplied.preview === true;
    const env = view.environments.find((e) => e.environmentId === config.environmentId);
    if (config.validateConfig === true) {
      const checked = tokenFetch.validateTokenType({ ...config, mode: 'request' });
      if (checked.problems.length > 0) return { ok: false, stage: 'check', problems: checked.problems };
    }
    // Headers come either as a record (from an API the snapshot knows) or as "Name: value" lines (from a token address).
    const headerRecord = typeof config.headers === 'string'
      ? Object.fromEntries(tokenFetch.parseHeaderLines(config.headers).headers.map((h) => [h.name, h.value]))
      : (config.headers && typeof config.headers === 'object' ? { ...config.headers } : {});
    const bearer = config.auth === 'bearer' ? String(config.bearer || '') : '';
    const basic = config.auth === 'basic' ? String(config.basic || '') : '';
    const run = {
      url: config.url, method: config.method, body: config.body === undefined ? null : config.body,
      headers: headerRecord, confirmWrite: config.confirmWrite === true,
      confirmInsecure: config.confirmInsecure === true,
      acceptIncomplete: config.acceptIncomplete === true,
      auth: ['bearer', 'basic'].includes(config.auth) ? config.auth : 'none', bearer, basic,
    };
    if (run.body !== null && !Object.keys(run.headers).some((h) => h.toLowerCase() === 'content-type')) {
      run.headers['Content-Type'] = config.contentType === 'form' ? 'application/x-www-form-urlencoded' : 'application/json';
    }
    const secrets = [bearer, ...basicSecrets(basic)];
    for (const secret of secrets) aiRedaction.registerSecret(secret, 1);
    let approvedOrigin = savedType && savedType.url ? new URL(savedType.url).origin : '';
    if (preview) {
      try {
        approvedOrigin = new URL(config.url).origin;
      } catch {
        approvedOrigin = '';
      }
    }
    const problems = tokenFetch.checkTokenRun(run, config.operation, env, approvedOrigin, preview);
    if (problems.length > 0) return { ok: false, stage: 'check', problems };
    // The access token and Basic credential are added here, after the checks, so a request cannot set them by itself.
    const sent = run.auth === 'bearer' ? { ...run.headers, Authorization: `Bearer ${bearer}` }
      : run.auth === 'basic' ? { ...run.headers, Authorization: basic } : run.headers;
    const lines = [`${run.method} ${maskSecrets(run.url, secrets)}`];
    for (const [name, value] of Object.entries(sent)) {
      lines.push(`${name}: ${name.toLowerCase() === 'authorization' ? '•••• (hidden)' : value}`);
    }
    if (run.body !== null) lines.push('', maskSecrets(run.body, secrets));
    const requestSummary = lines.join('\n');
    let res;
    try {
      res = await send({
        method: run.method, url: run.url, headers: sent, body: run.body,
        policy: approvedOrigin || env ? {
          origin: approvedOrigin || env.baseUrl,
          allowPrivate: true,
          // The invalid-certificate option belongs to the environment's own origin only, not to a different token host.
          allowInvalidCertificate: !!(env && env.allowInvalidCertificate === true && env.baseUrl
            && new URL(run.url).origin === new URL(env.baseUrl).origin),
          ...(ctx.network && env ? await ctx.network.forRequest(env, run.url) : {}),
        } : null,
      });
    } catch (err) {
      const code = err && err.code ? `${err.code}: ` : '';
      const reason = err && err.message ? err.message : 'unknown error';
      return { ok: false, stage: 'network', problems: [`The request did not complete. ${code}${reason}`], requestSummary };
    }
    const responseExcerpt = maskSecrets(res.body, secrets).slice(0, 800);
    if (res.status < 200 || res.status >= 300) {
      return { ok: false, stage: 'http', status: res.status, problems: [`The token API answered HTTP ${res.status}.`], responseExcerpt, requestSummary };
    }
    const got = tokenFetch.extractToken(res.body, config.tokenField);
    if (!got.ok) return { ok: false, stage: 'field', status: res.status, problems: [got.problem], responseExcerpt, requestSummary };
    aiRedaction.registerSecret(got.token, 1);
    const expiry = require('../tokenExpiry').tokenExpiry(got.token, res.body);
    return {
      ok: true, status: res.status, token: got.token, tokenLength: got.token.length, production: env?.production === true,
      ...(expiry ? { expiresAt: expiry.expiresAt, expirySource: expiry.source } : {}),
      responseExcerpt, requestSummary,
    };
  }

  ipcMain.handle('token:fetch', (event, input) => runTokenCall(input, event.sender));

  // Sign-in state for the OAuth token types. Nothing here returns a token or a secret.
  ipcMain.handle('oauth:status', (_event, input) => (ctx.oauth ? ctx.oauth.status(input.tokenTypeId, input.environmentId) : { signedIn: false }));
  ipcMain.handle('oauth:cancel', (_event, input) => ({ ok: ctx.oauth ? ctx.oauth.cancel(input.tokenTypeId, input.environmentId) : false }));
  ipcMain.handle('oauth:disconnect', (_event, input) => { if (ctx.oauth) ctx.oauth.disconnect(input.tokenTypeId, input.environmentId); return { ok: true }; });
  Object.assign(ctx, { savedTokenTypes, environmentNames, tokenTypesForWindow: forWindow });
};
