// Split from main.js (step S03). IPC handlers and helpers for this area. Shared state and cross-area helpers live on `ctx`.

module.exports = function register(ctx) {
  const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session } = require('electron');
  const profilePolicy = require('../profiles/policy');
  const storage = require('../storage');
  const aiRedaction = require('../aiRedaction');
  const aiFeatures = require('../aiFeatures');
  const ollama = require('../ollama');
  const openaiCompatible = require('../openaiCompatible');
  const assist = require('../assist');
  const docAgent = require('../docAgent');
  const { runDocumentation, needsDescription: docJobNeeds } = require('../docJob');
  const claudeApi = require('../claudeApi');
  const agents = require('../agents');
  const aiProbe = require('../ai/probe');
  const aiHealth = require('../ai/health');
  const aiUsage = require('../ai/usage');
  const { normalizeModels } = require('../ai/models');
  // The latest probe result per provider, server and model, kept for this session so a save can refuse a model known not to chat.
  const modelProbes = new Map();
  const probeKey = (provider, baseUrl, model) => `${provider}|${baseUrl}|${model}`;


  // AI settings apply to search, request planning, and documentation. API keys are held only for this session.
  const savedDocSettings = () => {
    try {
      const data = storage.readJson(ctx.docSettingsFile);
      const settings = data && typeof data === 'object' ? data : {};
      aiRedaction.registerSensitiveValues(settings);
      const models = normalizeModels(settings);
      // `model` stays the chat model, so every older code path keeps working.
      const normalized = { ...settings, ...models, model: models.chatModel };
      if (docProviderFor(settings) === 'local') ollama.configure(normalized);
      return { ...normalized, aiFeatures: aiFeatures.sanitize(settings.aiFeatures) };
    } catch {
      return {};
    }
  };
  // A profile marked sensitive is held to the local model whatever was saved (step S74, SEC-N26); this is the one place
  // that decides which provider is used, so every AI feature follows it.
  const docProviderFor = (settings) => profilePolicy.effectiveProvider(['claude', 'openai'].includes(settings.provider) ? settings.provider : 'local', ctx.profile);
  const docProvider = () => docProviderFor(savedDocSettings());
  const activeApiKey = () => ctx.providerApiKeys[docProvider()] || '';
  const openaiSettings = () => openaiCompatible.connection(savedDocSettings());
  const activeModel = () => {
    const provider = docProvider();
    if (provider === 'openai') return openaiSettings().model;
    if (provider === 'claude') return claudeApi.DEFAULT_MODEL;
    return ollama.model();
  };

  ipcMain.handle('model:status', async () => {
    const provider = docProvider();
    if (provider === 'openai') return openaiCompatible.status({ ...openaiSettings(), key: activeApiKey() });
    if (provider === 'claude') {
      return activeApiKey()
        ? { available: true, model: activeModel() }
        : { available: false, model: activeModel(), reason: 'Set an API key in AI settings to use Claude.' };
    }
    return ollama.status();
  });

  ipcMain.handle('model:list', async (_event, input) => {
    const provider = input && ['local', 'openai'].includes(input.provider) ? input.provider : docProvider();
    const blockedList = profilePolicy.blockedProviderMessage(provider, ctx.profile);
    if (blockedList) return { ok: false, models: [], problem: blockedList, code: 'E_PROFILE_SENSITIVE' };
    try {
      if (provider === 'local') return { ok: true, models: await ollama.listModels({ baseUrl: String(input?.baseUrl || savedDocSettings().baseUrl || '') }) };
      return { ok: true, models: await openaiCompatible.listModels({ ...openaiCompatible.connection(input || openaiSettings()), key: activeApiKey() }) };
    } catch (e) {
      return { ok: false, problem: e instanceof Error ? e.message : 'The AI server could not list its models.' };
    }
  });

  // kind 'manual' is the Documentation window's prompt; 'auto' is the prompt used after a scan.
  const docInstructions = (kind = 'manual') => docAgent.instructionsOrDefault(savedDocSettings()[kind === 'auto' ? 'afterScanInstructions' : 'instructions']);
  const generateAfterScanSaved = () => savedDocSettings().generateAfterScan !== false;// The background run started after a scan. One run at a time; the page polls its status.
  ctx.docJob = { state: 'idle' };ctx.docAbortController = null;

  const usableOperation = (o) => ({
    revisionId: o.revisionId, httpMethod: o.httpMethod, pathTemplate: o.pathTemplate, serviceName: o.serviceName,
    summary: o.summary, description: o.description, contractVersion: o.contractVersion, lifecycleStatus: o.lifecycleStatus, visibility: o.visibility, definition: o.definition,
  });

  // Every chat call the AI features make goes through docChat, so the usage meter and the daily budget are applied here, once.
  const usageMeter = () => aiUsage.createMeter({ file: ctx.aiUsageFile });
  ctx.aiMeter = usageMeter;
  const dailyBudget = () => aiUsage.sanitizeBudget(savedDocSettings().dailyTokenBudget);
  function docChat(signal) {
    const base = docChatUnmetered(signal);
    return { ...base, chat: aiUsage.meteredChat(base.chat, { meter: usageMeter(), provider: base.source, model: activeModel(), dailyTokens: dailyBudget }) };
  }

  function docChatUnmetered(signal) {
    const provider = docProvider();
    if (provider === 'claude') {
      const key = ctx.providerApiKeys.claude;
      return { source: 'claude', chat: (s, u) => claudeApi.chatJson(s, u, { key, signal }) };
    }
    if (provider === 'openai') {
      const settings = openaiSettings();
      const key = ctx.providerApiKeys.openai;
      return {
        source: 'openai',
        chat: (s, u) => openaiCompatible.chatJson(s, u, { ...settings, key, signal }, 180000),
      };
    }
    // A local model on a laptop can be slow, so it gets longer than the default before a call is counted as failed.
    return { source: 'local', chat: (s, u) => ollama.chatJson(s, u, 180000, signal) };
  }

  /** Whether a model is ready to write descriptions, with the reason when it is not. */
  async function modelReady() {
    if (!aiFeatures.enabled(savedDocSettings(), 'documentation')) {
      return { ok: false, reason: 'AI documentation is disabled in Settings. Creating factual descriptions from the API contract.' };
    }
    if (docProvider() === 'claude') {
      return activeApiKey() ? { ok: true } : { ok: false, reason: 'No API key is set for this session. Enter one in AI settings, or choose another provider.' };
    }
    if (docProvider() === 'openai') {
      const status = await openaiCompatible.status({ ...openaiSettings(), key: activeApiKey() });
      return status.available ? { ok: true } : { ok: false, reason: status.reason || 'The configured AI model is unavailable.' };
    }
    const st = await ollama.status();
    return st && st.available ? { ok: true } : { ok: false, reason: `The local model is not running${st && st.reason ? ` (${st.reason})` : ''}. Start it to write descriptions.` };
  }

  /** Starts a background documentation run after a scan, using factual descriptions when AI is unavailable. */
  async function afterScanDocs(text, flag) {
    if (flag === false) return { status: 'skipped', reason: 'Writing descriptions was turned off for this scan.' };
    if (ctx.docJob.state === 'running') return { status: 'busy', reason: 'A documentation run is already in progress.' };
    const ready = await modelReady();
    if (!ctx.docsFile) return { status: 'skipped', reason: 'The app is not ready yet.' };
    let snapshot;
    try {
      snapshot = JSON.parse(text);
    } catch {
      return { status: 'skipped', reason: 'The scan result could not be read.' };
    }
    const docs = docAgent.load(ctx.docsFile);
    const ops = (snapshot.operations || []).filter((o) => docJobNeeds(o, docs)).map(usableOperation);
    if (ops.length === 0) return { status: 'done', total: 0, reason: 'Every API already has a description.' };
    aiRedaction.registerSensitiveValues(ops);
    const reason = ready.ok ? '' : `AI is unavailable. Creating factual documentation from the API contract. ${ready.reason || ''}`.trim();
    const controller = new AbortController();
    ctx.docAbortController = controller;
    const { source, chat } = ready.ok ? docChat(controller.signal) : { source: 'template', chat: async () => '' };
    ctx.docJob = { state: 'running', total: ops.length, done: 0, fromModel: 0, factual: 0, reason };
    runDocumentation({
      operations: ops, chat, source, instructions: docInstructions('auto'),
      save: (results) => docAgent.merge(ctx.docsFile, results),
      shouldStop: () => controller.signal.aborted,
      onProgress: (status) => {
        if (ctx.docAbortController === controller) ctx.docJob = { ...ctx.docJob, ...status, reason: status.reason || ctx.docJob.reason || '' };
      },
    }).then((status) => {
      if (ctx.docAbortController !== controller) return;
      ctx.docJob = { ...ctx.docJob, ...status, reason: status.reason || ctx.docJob.reason || '' };
      ctx.docAbortController = null;
    }).catch((e) => {
      if (ctx.docAbortController !== controller) return;
      ctx.docJob = { ...ctx.docJob, state: controller.signal.aborted ? 'stopped' : 'failed', reason: controller.signal.aborted ? 'Stopped by user.' : String(e && e.message ? e.message : 'The run failed.') };
      ctx.docAbortController = null;
    });
    return { status: 'started', total: ops.length, factualFallback: !ready.ok, reason };
  }

  ipcMain.handle('docs:get', () => ({
    docs: ctx.docsFile ? docAgent.load(ctx.docsFile) : {},
    overviews: ctx.docsFile ? docAgent.loadOverviews(ctx.docsFile) : {},
    provider: docProvider(),
    instructions: docInstructions('manual'),
    afterScanInstructions: docInstructions('auto'),
    defaultInstructions: docAgent.DEFAULT_INSTRUCTIONS,
    externalPrompts: docAgent.externalPrompts(docInstructions('manual')),
    generateAfterScan: generateAfterScanSaved(),
    aiFeatures: aiFeatures.sanitize(savedDocSettings().aiFeatures),
    requestPlanningInstructions: typeof savedDocSettings().requestPlanningInstructions === 'string'
      ? savedDocSettings().requestPlanningInstructions
      : '',
    hasKey: activeApiKey() !== '',
    baseUrl: docProvider() === 'openai' ? openaiSettings().baseUrl : (docProvider() === 'local' ? savedDocSettings().baseUrl || 'http://127.0.0.1:11434' : ''),
    model: docProvider() === 'openai' ? openaiSettings().model : (savedDocSettings().model || ''),
    chatModel: docProvider() === 'openai' ? openaiSettings().model : (savedDocSettings().chatModel || ''),
    embeddingModel: docProvider() === 'claude' ? '' : (savedDocSettings().embeddingModel || ''),
    modelsMigrated: savedDocSettings().migrated || '',
    embeddingsSupported: docProvider() !== 'claude',
    aiHealth: aiHealth.aiHealth({ provider: docProvider(), chatModel: savedDocSettings().chatModel, embeddingModel: savedDocSettings().embeddingModel }),
    dailyTokenBudget: dailyBudget(),
    aiUsage: usageMeter().today(),
    profileSensitive: !!(ctx.profile && ctx.profile.sensitive),
  }));

  ipcMain.handle('docs:settings', (_event, input) => {
    if (!ctx.docSettingsFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const current = savedDocSettings();
    aiRedaction.registerSensitiveValues(input);
    const next = { ...current };
    if (input && ['claude', 'local', 'openai'].includes(input.provider)) {
      const blocked = profilePolicy.blockedProviderMessage(input.provider, ctx.profile);
      if (blocked) return { ok: false, problem: blocked, code: 'E_PROFILE_SENSITIVE' };
      // A hosted provider receives (redacted) questions and descriptions, so the user agrees to the current wording first.
      if (input.provider !== 'local' && input.provider !== current.provider && ctx.consent) {
        const asked = ctx.consent().status('hosted-ai', input.provider);
        if (asked.ok && asked.needed) return { ok: false, problem: 'Read and accept the notice about sending data to a hosted AI provider first.', code: 'E_CONSENT_REQUIRED' };
      }
      next.provider = input.provider;
    }
    if (input && typeof input.baseUrl === 'string') next.baseUrl = input.baseUrl.trim().slice(0, 300);
    // `chatModel` is the new name for `model`; both are kept in step. `embeddingModel` is separate and optional.
    if (input && typeof input.chatModel === 'string') next.chatModel = input.chatModel.trim().slice(0, 160);
    else if (input && typeof input.model === 'string') next.chatModel = input.model.trim().slice(0, 160);
    if (typeof next.chatModel === 'string') next.model = next.chatModel;
    else delete next.chatModel;
    if (input && typeof input.embeddingModel === 'string') next.embeddingModel = input.embeddingModel.trim().slice(0, 160);
    if (next.chatModel) {
      const known = modelProbes.get(probeKey(docProviderFor(next), String(next.baseUrl || ''), next.chatModel));
      if (known && known.kind === 'embedding-only') return { ok: false, problem: aiProbe.chatSlotMessage(next.chatModel, known) };
    }
    if (docProviderFor(next) === 'openai') {
      try {
        Object.assign(next, openaiCompatible.connection(next));
      } catch (e) {
        return { ok: false, problem: e instanceof Error ? e.message : 'The AI server settings are invalid.' };
      }
    }
    // Blank text means "use the default", so the saved value is removed.
    for (const key of ['instructions', 'afterScanInstructions']) {
      if (input && typeof input[key] === 'string') {
        const text = input[key].trim().slice(0, 3000);
        if (text === '') delete next[key];
        else next[key] = text;
      }
      if (input && input.aiFeatures && typeof input.aiFeatures === 'object') {
        next.aiFeatures = aiFeatures.sanitize(input.aiFeatures);
      } else if (!current.aiFeatures) {
        next.aiFeatures = aiFeatures.sanitize(null);
      }
      if (input && typeof input.requestPlanningInstructions === 'string') {
        const text = input.requestPlanningInstructions.trim().slice(0, 3000);
        if (text === '') delete next.requestPlanningInstructions;
        else next.requestPlanningInstructions = text;
      }
    }
    if (input && typeof input.generateAfterScan === 'boolean') next.generateAfterScan = input.generateAfterScan;
    if (input && input.dailyTokenBudget !== undefined) next.dailyTokenBudget = aiUsage.sanitizeBudget(input.dailyTokenBudget);
    // No backup copies: this file can hold provider settings, and a copy would only duplicate them.
    storage.writeJson(ctx.docSettingsFile, next, { pretty: false, backups: false });
    if (docProviderFor(next) === 'local') ollama.configure(next);
    for (const window of BrowserWindow.getAllWindows()) window.webContents.send('model:settings-changed');
    return {
      ok: true,
      provider: docProvider(),
      hasKey: activeApiKey() !== '',
      instructions: docInstructions('manual'),
      afterScanInstructions: docInstructions('auto'),
      generateAfterScan: generateAfterScanSaved(),
      aiFeatures: aiFeatures.sanitize(next.aiFeatures),
      baseUrl: openaiSettings().baseUrl,
      model: openaiSettings().model,
      chatModel: next.chatModel || '',
      embeddingModel: next.embeddingModel || '',
      dailyTokenBudget: aiUsage.sanitizeBudget(next.dailyTokenBudget),
    };
  });

  // Tiny fixed test requests to a model, on request. Nothing from the user's data is sent.
  ipcMain.handle('models:probe', async (_event, input) => {
    const provider = input && ['local', 'openai', 'claude'].includes(input.provider) ? input.provider : docProvider();
    const model = String((input && input.model) || '').trim().slice(0, 160);
    const blockedProbe = profilePolicy.blockedProviderMessage(provider, ctx.profile);
    if (blockedProbe) return { ok: false, problem: blockedProbe, code: 'E_PROFILE_SENSITIVE' };
    const wants = input && ['chat', 'embedding', 'both'].includes(input.wants) ? input.wants : 'both';
    if (!model) return { ok: false, problem: 'Choose a model first.' };
    try {
      let adapters;
      let baseUrl = '';
      if (provider === 'claude') {
        const key = ctx.providerApiKeys.claude;
        if (!key) return { ok: false, problem: 'Enter the API key for Claude first.' };
        adapters = { chat: (system, user) => claudeApi.chatJson(system, user, { key }), embed: async () => { throw new Error('Claude does not provide embeddings.'); } };
      } else if (provider === 'openai') {
        const conn = openaiCompatible.connection({ baseUrl: (input && input.baseUrl) || openaiSettings().baseUrl, model });
        baseUrl = conn.baseUrl;
        const key = ctx.providerApiKeys.openai;
        adapters = { chat: (system, user) => openaiCompatible.chatJson(system, user, { ...conn, key }, 20000), embed: (texts) => openaiCompatible.embed(texts, { ...conn, key }) };
      } else {
        baseUrl = String((input && input.baseUrl) || savedDocSettings().baseUrl || '');
        ollama.baseUrl({ baseUrl }); // refuses an address that is not on this computer before anything is sent
        adapters = { chat: (system, user) => ollama.chatJsonWith({ model, baseUrl }, system, user, 20000), embed: (texts) => ollama.embed(texts, { model, baseUrl }) };
      }
      const result = await aiProbe.probe({ ...adapters, wants });
      modelProbes.set(probeKey(provider, baseUrl, model), result);
      return { ok: true, provider, model, wants, result, message: wants === 'embedding' ? '' : aiProbe.chatSlotMessage(model, result) };
    } catch (e) {
      return { ok: false, problem: e instanceof Error ? e.message : 'The model could not be checked.' };
    }
  });

  ipcMain.handle('docs:key', (_event, input) => {
    const provider = input && (input.provider === 'claude' || input.provider === 'openai') ? input.provider : docProvider();
    if (provider !== 'claude' && provider !== 'openai') {
      return { ok: false, problem: 'The selected AI provider does not use an API key.' };
    }
    const blockedKey = profilePolicy.blockedProviderMessage(provider, ctx.profile);
    if (blockedKey) return { ok: false, problem: blockedKey, code: 'E_PROFILE_SENSITIVE' };
    ctx.providerApiKeys[provider] = input && typeof input.key === 'string' ? input.key.trim().slice(0, 500) : '';
    aiRedaction.registerSecret(ctx.providerApiKeys[provider], 1);
    return { ok: true, hasKey: ctx.providerApiKeys[provider] !== '' };
  });

  // The background run's status, for the page to show progress.
  ipcMain.handle('docs:job', () => ctx.docJob);
  ipcMain.handle('docs:jobStop', () => {
    if (ctx.docJob.state !== 'running') return ctx.docJob;
    ctx.docAbortController?.abort();
    ctx.docJob = { ...ctx.docJob, state: 'stopped', reason: 'Stopped by user.' };
    return ctx.docJob;
  });

  // Writes descriptions in background chunks from the Documentation window.
  ipcMain.handle('docs:generate', async (_event, input) => {
    if (!ctx.docsFile) return { ok: false, problem: 'The app is not ready yet.' };
    if (ctx.docJob.state === 'running') return { ok: false, problem: 'A run is already writing descriptions in the background. Stop it, or wait for it to finish.' };
    const ops = Array.isArray(input && input.operations) ? input.operations : [];
    const usable = ops.filter((o) => o && typeof o.revisionId === 'string' && o.definition).map(usableOperation);
    if (usable.length === 0) return { ok: false, problem: 'No APIs to describe.' };
    aiRedaction.registerSensitiveValues(usable);
    const ready = await modelReady();
    const fallbackReason = ready.ok ? '' : 'The AI provider is unavailable, so Reqzen is creating factual documentation from the API contract.';
    const controller = new AbortController();
    ctx.docAbortController = controller;
    const model = ready.ok ? docChat(controller.signal) : { source: 'template', chat: async () => '' };
    const { source, chat } = model;
    ctx.docJob = { state: 'running', total: usable.length, done: 0, fromModel: 0, factual: 0, reason: fallbackReason };
    runDocumentation({
      operations: usable,
      chat,
      source,
      instructions: docInstructions('manual'),
      save: (results) => docAgent.merge(ctx.docsFile, results),
      shouldStop: () => controller.signal.aborted,
      onProgress: (status) => {
        if (ctx.docAbortController === controller) ctx.docJob = { ...ctx.docJob, ...status };
      },
    }).then((status) => {
      if (ctx.docAbortController !== controller) return;
      ctx.docJob = { ...ctx.docJob, ...status };
      ctx.docAbortController = null;
    }).catch((e) => {
      if (ctx.docAbortController !== controller) return;
      ctx.docJob = { ...ctx.docJob, state: controller.signal.aborted ? 'stopped' : 'failed', reason: controller.signal.aborted ? 'Stopped by user.' : String(e && e.message ? e.message : 'The run failed.') };
      ctx.docAbortController = null;
    });
    return { ok: true, started: true, total: usable.length, factualFallback: !ready.ok, reason: fallbackReason };
  });

  ipcMain.handle('docs:overview', async (_event, input) => {
    if (!ctx.docsFile) return { ok: false, problem: 'The app is not ready yet.' };
    if (!aiFeatures.enabled(savedDocSettings(), 'documentation')) {
      return { ok: false, problem: 'AI documentation is turned off in Settings → AI model and provider.' };
    }
    const serviceName = input && typeof input.serviceName === 'string' ? input.serviceName.slice(0, 100) : '';
    const ops = Array.isArray(input && input.operations) ? input.operations.slice(0, 200) : [];
    if (serviceName === '' || ops.length === 0) return { ok: false, problem: 'No APIs for this service.' };
    aiRedaction.registerSensitiveValues({ serviceName, operations: ops, instructions: docInstructions('manual') });
    const { source, chat } = docChat();
    if (source === 'claude' && activeApiKey() === '') return { ok: false, problem: 'Enter an API key in AI settings first.' };
    const result = await docAgent.runOverview({ serviceName, operations: ops.map((o) => ({ httpMethod: o.httpMethod, pathTemplate: o.pathTemplate, summary: o.summary })), chat, source, instructions: docInstructions('manual') });
    if (result.modelFailed) return { ok: false, problem: 'The model did not answer. Check that it is running or that the key is valid.' };
    const overviews = docAgent.saveOverview(ctx.docsFile, serviceName, result.overview, result.source);
    return { ok: true, overview: result.overview, source: result.source, overviews };
  });

  ipcMain.handle('assist:rank', async (_event, input) => {
    aiRedaction.registerSensitiveValues(input);
    const candidates = Array.isArray(input && input.candidates) ? input.candidates : [];
    const offered = candidates.slice(0, assist.MAX_CANDIDATES).map((c) => String(c.id));
    if (offered.length === 0 || typeof input.query !== 'string' || input.query.trim() === '') {
      return { ok: true, ids: [] };
    }
    try {
      const prompt = assist.rankPrompt(input.query, candidates);
      const text = await docChat().chat(prompt.system, prompt.user);
      return { ok: true, ids: assist.parseRank(text, offered) };
    } catch (e) {
      return { ok: false, problem: e instanceof Error ? e.message : 'The AI model failed.' };
    }
  });

  // The search agents: Supervisor decides, Discovery ranks. The page sends the question and the offline candidates.
  ipcMain.handle('agent:search', async (_event, input) => {
    if (!aiFeatures.enabled(savedDocSettings(), 'search')) {
      return { ok: false, problem: 'AI catalog suggestions are turned off in Settings → AI model and provider.' };
    }
    aiRedaction.registerSensitiveValues(input);
    const candidates = Array.isArray(input && input.candidates) ? input.candidates : [];
    const instructions = input && typeof input.instructions === 'string' ? input.instructions.slice(0, 6000) : '';
    const question = input && typeof input.question === 'string' ? input.question : '';
    if (question.trim() === '') return { ok: false, problem: 'Type a question first.' };
    try {
      const result = await agents.runAgents({
        question,
        candidates,
        instructions,
        chat: docChat().chat,
      });
      return { ok: true, ...result };
    } catch (e) {
      return { ok: false, problem: e instanceof Error ? e.message : 'The agents could not run.' };
    }
  });

  ipcMain.handle('assist:plan', async (_event, input) => {
    if (!aiFeatures.enabled(savedDocSettings(), 'requestPlanning')) {
      return { ok: false, problem: 'AI request planning is turned off in Settings → AI model and provider.' };
    }
    aiRedaction.registerSensitiveValues(input);
    if (!input || typeof input.description !== 'string' || input.description.trim() === '' || !input.operation) {
      return { ok: false, problem: 'Describe the call first.' };
    }
    try {
      const prompt = assist.planPrompt(input.description, input.operation);
      const instructions = String(savedDocSettings().requestPlanningInstructions || '').trim();
      if (instructions) prompt.user += `\n\nWorkspace instructions: ${assist.redact(instructions)}`;
      const text = await docChat().chat(prompt.system, prompt.user);
      return { ok: true, ...assist.parsePlan(text, input.operation, input.description) };
    } catch (e) {
      return { ok: false, problem: e instanceof Error ? e.message : 'The AI model failed.' };
    }
  });
  Object.assign(ctx, { afterScanDocs, savedDocSettings, docChat, modelReady });
};
