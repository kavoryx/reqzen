// Split from main.js (step S03). IPC handlers and helpers for this area. Shared state and cross-area helpers live on `ctx`.

module.exports = function register(ctx) {
  const { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, session } = require('electron');
  const rescan = require('../workspace/rescan');
  const fs = require('fs');
  const path = require('path');
  const storage = require('../storage');
  const aiRedaction = require('../aiRedaction');
  const scanModeLib = require('../scanMode');
  const scanRunner = require('../scanRunner');
  const githubScan = require('../githubScan');
  const scanRules = require('../scanRules');
  const gitClone = require('../gitClone');
  const localScan = require('../localScan');
  const { findProjectsOffThread } = require('../findRunner');
  const catalogExport = require('../catalogExport');
  const docAgent = require('../docAgent');
  const tokenTypes = require('../tokenTypes');
  const selectionStore = require('../scanRulesSelection');
  const graphqlDetect = require('../graphql/detect');
  const graphqlRulesKey = (rules) => require('crypto').createHash('sha256').update(JSON.stringify(rules)).digest('hex').slice(0, 8);


  // Reads OpenAPI 3 files from GitHub folders. A saved scan is reused unless refresh is asked for. The token is used for
  // this scan only: it is not saved, not returned, and not put in the catalog or the report.
  const NO_GIT = 'Git is not installed on this computer. Install git and scan again, or clone the repository yourself and choose its folder with "Local folder":';

  function noGitProblems(sources) {
    const repo = sources.map((s) => githubScan.parseRepo(s.repo)).find(Boolean);
    const address = repo ? `https://github.com/${repo.owner}/${repo.repo}` : 'https://github.com/OWNER/REPO';
    return [NO_GIT, `git clone ${address}`];
  }

  // Clones the folders the scan needs, scans them, and deletes the copy unless the user asked to keep it. Repositories
  // shared by several services are cloned once. Copies are made under the app's data folder only.
  // How scans pick their rules (Settings > Scan rules): automatic unless the person chose to use only their chosen rules.
  const currentScanMode = () => { try { return scanModeLib.normalize(ctx.savedPreferences().scanMode); } catch { return scanModeLib.AUTOMATIC; } };

  async function cloneAndBuild(sources, { token, rules, graphqlRules, graphqlAuto, scanMode, keep, splitProjects }) {
    const parsed = sources.map((s) => {
      const repo = githubScan.parseRepo(s.repo);
      const folder = githubScan.cleanPath(s.path || (repo && repo.path) || '');
      return { src: s, repo, folder };
    });
    const bad = parsed.find((p) => !p.repo || p.folder === null);
    if (bad) return { ok: false, code: 'invalid', problem: 'Check the repository and folder addresses: use owner/repo or a github.com link, and a folder inside it.' };

    const groups = new Map();
    for (const p of parsed) {
      const key = `${p.repo.owner}/${p.repo.repo}@${p.repo.ref}`;
      if (!groups.has(key)) groups.set(key, { repo: p.repo, items: [] });
      groups.get(key).items.push(p);
    }

    const root = keep ? path.join(ctx.githubClonesDir, 'kept') : path.join(ctx.githubClonesDir, 'tmp');
    fs.mkdirSync(root, { recursive: true });
    const runDir = fs.mkdtempSync(path.join(root, 'scan-'));
    try {
      const folderSources = [];
      let index = 0;
      for (const { repo, items } of groups.values()) {
        index++;
        const parent = path.join(runDir, `${index}-${repo.owner}-${repo.repo}`.replace(/[^A-Za-z0-9._-]/g, '_'));
        fs.mkdirSync(parent, { recursive: true });
        const folders = [...new Set(items.map((p) => p.folder || ''))];
        const cloned = await gitClone.cloneRepo({ owner: repo.owner, repo: repo.repo, ref: repo.ref, folders, token, parentDir: parent });
        if (!cloned.ok) return { ok: false, code: cloned.code, problem: cloned.problem };
        for (const p of items) {
          const dir = p.folder ? path.join(cloned.dir, p.folder) : cloned.dir;
          folderSources.push({ folder: dir, service: p.src.service.trim(), split: splitProjects, exclude: p.src.exclude, label: `${repo.owner}/${repo.repo}${p.folder ? `/${p.folder}` : ''}` });
        }
      }
      const built = await scanRunner.runScan({ sources: folderSources, rules, graphqlRules, graphqlAuto, scanMode, signal: ctx.scanAbort && ctx.scanAbort.signal });
      return { ok: true, built, clonePaths: keep ? [runDir] : [] };
    } finally {
      if (!keep) gitClone.removeDir(runDir);
    }
  }

  // A scan is kept as the last snapshot, like an opened file, so the app shows it after a restart without scanning again.
  function rememberScan(sources, text) {
    try {
      const scanned = ctx.safeParse(text);
      if (!scanned || scanned.format !== 'api-explorer-snapshot') return;
      // A rescan keeps what the user added to the same services (custom fields), and says what changed (step S67).
      const carried = rescan.carryOver(scanned, ctx.openSnapshot);
      ctx.lastRescanReport = carried ? carried.report : null;
      const parsed = carried ? carried.snapshot : scanned;
      const names = sources.map((s) => s.service.trim() || path.basename(s.path.trim() || s.repo.trim())).filter(Boolean).join(', ');
      const workspaceItem = ctx.rememberWorkspaceSnapshot(`Source scan: ${names}`, JSON.stringify(parsed), { scanKey: names });
      if (workspaceItem) ctx.activeSnapshotId = workspaceItem.id;
      ctx.reconcileSavedLibrary(ctx.workspaceOperations());
      ctx.openSnapshot = parsed;
      ctx.saveLastSnapshot(workspaceItem ? workspaceItem.name : `Source scan: ${names}`, JSON.stringify(ctx.withKnownEnvironments(parsed)));
    } catch {
      // A scan that cannot be kept is still shown; it is only not remembered.
    }
  }

  // Reads a repository or folder for the scan rules. Modes: 'clone' (default: git, sparse, copy deleted after the scan),
  // 'api' (the GitHub API, the fallback), and 'folder' (a folder already on this computer). The result is cached until refresh.
  const runScanHandler = async (_event, input) => {
    aiRedaction.registerSensitiveValues(input);
    aiRedaction.registerSecret(input && input.token, 1);
    if (!ctx.githubCacheDir) return { ok: false, problems: ['The app is not ready yet.'] };
    const mode = input && ['clone', 'api', 'folder'].includes(input.mode) ? input.mode : 'clone';
    const keep = input && input.keepClone === true;
    // Each folder inside the given folder becomes its own service, named after it (clone and folder modes).
    const splitProjects = input && input.splitProjects === true;
    const sources = Array.isArray(input && input.sources)
      ? input.sources.slice(0, 30).map((s) => ({
        repo: String((s && s.repo) || '').slice(0, 300),
        path: String((s && s.path) || '').slice(0, 300),
        service: String((s && s.service) || '').slice(0, 100),
        // Stacks ('rest', 'graphql') the person left out of this project in the preview.
        exclude: scanModeLib.cleanExclude(s && s.exclude),
      }))
      : [];
    if (sources.length === 0 || sources.every((s) => s.repo.trim() === '')) return { ok: false, problems: ['Add at least one repository or folder.'] };
    if (mode === 'folder' && sources.some((s) => s.repo.trim() !== '' && !path.isAbsolute(s.repo.trim()))) {
      return { ok: false, problems: ['Choose each folder with Browse, so its full path is known.'] };
    }
    const token = input && typeof input.token === 'string' ? input.token.trim().slice(0, 300) : '';
    const refresh = input && input.refresh === true;
    // Held on ctx so a Cancel button (added with the scan UI) can stop the worker: ctx.scanAbort.abort().
    ctx.scanAbort = new AbortController();
    const rules = scanRules.activeRules(ctx.scanRulesFile ? scanRules.load(ctx.scanRulesFile) : null);
    const savedGraphql = ctx.graphqlRulesFile ? scanRules.load(ctx.graphqlRulesFile) : null;
    const graphqlRules = scanRules.activeGraphqlRules(savedGraphql);
    // Without GraphQL rules saved by the user, each project gets the rules that fit what it uses (Spring for GraphQL, DGS, ...).
    const scanMode = currentScanMode();
    const graphqlAuto = scanMode === scanModeLib.AUTOMATIC || !scanRules.hasSavedGraphqlRules(savedGraphql);
    // The cache key includes the GraphQL rules and whether they were chosen, so a new choice is never answered from an old scan.
    const file = path.join(ctx.githubCacheDir, `${githubScan.cacheKey(sources, rules, `${splitProjects ? `${mode}:split` : mode}:gql-${graphqlRulesKey(graphqlRules)}${graphqlAuto ? ':auto' : ''}:mode-${scanMode}${sources.some((s) => s.exclude.length) ? `:x-${sources.map((s) => s.exclude.join('+')).join(',')}` : ''}:v3`)}.json`);
    if (!refresh && fs.existsSync(file)) {
      try {
        const saved = storage.readJson(file);
        rememberScan(sources, saved.text);
        const documentation = await ctx.afterScanDocs(saved.text, input && typeof input.generateDocs === 'boolean' ? input.generateDocs : undefined);
        return { ok: true, cached: true, mode, scannedAt: saved.scannedAt, text: saved.text, report: saved.report, clonePaths: [], documentation };
      } catch {
        // A damaged saved scan is ignored and the source is read again.
      }
    }
    try {
      let built;
      let clonePaths = [];
      if (mode === 'folder') {
        built = await scanRunner.runScan({ graphqlRules, graphqlAuto, sources: sources.map((s) => ({ folder: s.repo.trim(), service: s.service.trim(), label: s.repo.trim(), split: splitProjects, exclude: s.exclude })), rules, scanMode, signal: ctx.scanAbort && ctx.scanAbort.signal });
      } else if (mode === 'api') {
        built = await githubScan.buildCatalog(sources, { token, rules });
        // The GitHub API mode reads REST sources only; say so, so a GraphQL service is not silently missing.
        if (built && built.report && Array.isArray(built.report.problems)) built.report.problems.push('GraphQL services are not scanned in GitHub API mode. Use "Clone" mode to scan GraphQL schemas and resolvers.');
      } else {
        const git = await gitClone.gitAvailable();
        if (!git.available) return { ok: false, code: 'no-git', problems: noGitProblems(sources) };
        const result = await cloneAndBuild(sources, { token, rules, graphqlRules, graphqlAuto, scanMode, keep, splitProjects });
        if (!result.ok) return { ok: false, code: result.code, problems: [result.problem] };
        built = result.built;
        clonePaths = result.clonePaths;
      }
      const scannedAt = new Date().toISOString();
      storage.writeJson(file, { scannedAt, sources, text: built.text, report: built.report }, { pretty: false, backups: false });
      rememberScan(sources, built.text);
      // A fresh scan can start writing descriptions in the background (see afterScanDocs).
      const documentation = await ctx.afterScanDocs(built.text, input && typeof input.generateDocs === 'boolean' ? input.generateDocs : undefined);
      return { ok: true, cached: false, mode, scannedAt, text: built.text, report: built.report, clonePaths, documentation };
    } catch (e) {
      return { ok: false, problems: [String(e && e.message ? e.message : 'The scan failed.').split(token || '\u0000').join('••••')] };
    }
  };
  // Progress in the dock or taskbar and a notification when it finishes while the window is unfocused (step S54).
  ipcMain.handle('github:scan', async (event, input) => {
    const counted = (fn) => (ctx.activity ? ctx.activity.track('scans', fn) : fn());
    if (!ctx.integration) return counted(() => runScanHandler(event, input));
    const result = await counted(() => ctx.integration.track('scan', 'scan', () => runScanHandler(event, input)));
    // A folder that scanned well joins the system's recent list (Dock menu, jump list).
    if (result && result.ok && result.mode === 'folder' && input && Array.isArray(input.sources)) {
      for (const source of input.sources.slice(0, 30)) if (source && typeof source.repo === 'string') ctx.integration.recents.add(source.repo.trim());
    }
    return result;
  });

  // Stops the scan that is running, if any (the worker is terminated).
  ipcMain.handle('github:scanCancel', () => {
    if (!ctx.scanAbort) return { ok: true, running: false };
    ctx.scanAbort.abort();
    return { ok: true, running: true };
  });

  // A copy kept on purpose, listed so the user can delete it from the scan window. Only copies under 'kept' can be deleted.
  ipcMain.handle('github:listClones', () => {
    if (!ctx.githubClonesDir) return { paths: [] };
    const kept = path.join(ctx.githubClonesDir, 'kept');
    try {
      return { paths: fs.readdirSync(kept, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(kept, d.name)) };
    } catch {
      return { paths: [] };
    }
  });

  ipcMain.handle('github:deleteClone', (_event, input) => {
    const target = input && typeof input.path === 'string' ? input.path : '';
    const kept = ctx.githubClonesDir ? path.join(ctx.githubClonesDir, 'kept') : '';
    if (!kept || !gitClone.isInside(kept, target)) return { ok: false, problems: ['That copy was not kept by this app, so it is not deleted here.'] };
    if (!fs.existsSync(target)) return { ok: true };
    return gitClone.removeDir(target) ? { ok: true } : { ok: false, problems: ['The folder could not be deleted. Close any program using it and try again.'] };
  });

  // Finds the projects inside a parent folder, so the user can confirm them before a scan (see lib/projectFinder.js).
  ipcMain.handle('projects:findLocal', async (_event, input) => {
    const folder = input && typeof input.folder === 'string' ? input.folder.trim() : '';
    if (!path.isAbsolute(folder)) return { ok: false, problems: ['Choose the folder with Browse.'] };
    try {
      if (!fs.statSync(folder).isDirectory()) return { ok: false, problems: ['That is a file, not a folder.'] };
    } catch {
      return { ok: false, problems: ['The folder cannot be read.'] };
    }
    const rules = scanRules.activeRules(ctx.scanRulesFile ? scanRules.load(ctx.scanRulesFile) : null);
    let found;
    try {
      found = await findProjectsOffThread(folder, rules, { scanMode: currentScanMode() });
    } catch (error) {
      return { ok: false, problems: [error && error.message ? error.message : 'The projects could not be found.'] };
    }
    return { ok: true, projects: found.projects, notes: found.notes };
  });

  // The same for a repository: only the parent folder is cloned (sparse), read, and then deleted. Paths are repository paths.
  ipcMain.handle('projects:findGitHub', async (_event, input) => {
    aiRedaction.registerSensitiveValues(input);
    aiRedaction.registerSecret(input && input.token, 1);
    if (input && input.mode === 'api') {
      const repoInput = `${String(input.repo || '').trim()}${String(input.branch || '').trim() ? `@${String(input.branch).trim()}` : ''}`;
      const repo = githubScan.parseRepo(repoInput);
      const folder = githubScan.cleanPath(input.path ? input.path : '');
      if (!repo || folder === null) return { ok: false, problems: ['Check the repository, branch, and folder addresses.'] };
      return {
        ok: true,
        projects: [{
          name: folder ? folder.split('/').pop() : repo.repo,
          path: folder,
          manifest: `GitHub API · ${repo.owner}/${repo.repo}${repo.ref ? `@${repo.ref}` : ''}`,
          languages: [],
          frameworks: [],
          operations: 0,
        }],
        notes: ['Remote API mode inspects supported source files through GitHub.'],
      };
    }
    const repoInput = `${String(input && input.repo || '').trim()}${String(input && input.branch || '').trim() ? `@${String(input.branch).trim()}` : ''}`;
    const repo = githubScan.parseRepo(repoInput);
    const folder = githubScan.cleanPath(input && input.path ? input.path : '');
    if (!repo || folder === null) return { ok: false, problems: ['Check the repository and folder addresses.'] };
    if (!ctx.githubClonesDir) return { ok: false, problems: ['The app is not ready yet.'] };
    const git = await gitClone.gitAvailable();
    if (!git.available) return { ok: false, code: 'no-git', problems: noGitProblems([{ repo: input.repo }]) };
    const token = input && typeof input.token === 'string' ? input.token.trim().slice(0, 300) : '';
    const rules = scanRules.activeRules(ctx.scanRulesFile ? scanRules.load(ctx.scanRulesFile) : null);
    const tmp = fs.mkdtempSync(path.join(ctx.githubClonesDir, 'tmp', 'find-'));
    try {
      const cloned = await gitClone.cloneRepo({ owner: repo.owner, repo: repo.repo, ref: repo.ref, folders: [folder || ''], token, parentDir: tmp });
      if (!cloned.ok) return { ok: false, code: cloned.code, problems: [cloned.problem] };
      const base = folder ? path.join(cloned.dir, folder) : cloned.dir;
      const found = await findProjectsOffThread(base, rules, { scanMode: currentScanMode() });
      // Local copy paths are not returned: a project is identified by its path inside the repository.
      const projects = found.projects.map(({ absolute, ...p }) => ({ ...p, path: [folder || '', p.path].filter(Boolean).join('/') }));
      return { ok: true, projects, notes: found.notes };
    } catch (e) {
      return { ok: false, problems: [String(e && e.message ? e.message : 'The projects could not be found.').split(token || '\u0000').join('••••')] };
    } finally {
      gitClone.removeDir(tmp);
    }
  });

  // Exports a catalogue as JSON or CSV. Sharing exports include request data or variable values only with explicit opt-in.
  ipcMain.handle('catalog:export', async (event, input) => {
    const format = input && input.format === 'csv' ? 'csv' : 'json';
    let catalog;
    try {
      const docs = ctx.docsFile ? docAgent.load(ctx.docsFile) : {};
      const overviews = ctx.docsFile ? docAgent.loadOverviews(ctx.docsFile) : {};
      catalog = input && input.share === true ? catalogExport.buildShareCatalog({
        snapshot: ctx.openSnapshot,
        environments: ctx.currentView().environments,
        types: ctx.savedTokenTypes(),
        savedVariables: ctx.savedVariables(),
        selections: input,
        docs,
        overviews,
      }) : catalogExport.buildCatalog({
        snapshot: input && input.external === true ? ctx.openSnapshot : input && input.snapshot,
        docs,
        overviews,
        defaultEnvironmentId: input && typeof input.defaultEnvironmentId === 'string' ? input.defaultEnvironmentId : '',
        includeGenerated: !(input && input.includeGenerated === false),
        exportedBy: 'Reqzen',
        // Services, environments and token types are chosen in the export dialog. Token types never carry values.
        services: input && Array.isArray(input.services) ? input.services.filter((x) => typeof x === 'string') : null,
        includeEnvironments: !(input && (input.external === true || input.includeEnvironments === false)),
        tokenTypes: input && input.external !== true && input.includeTokenTypes === true ? tokenTypes.exportRows(ctx.savedTokenTypes(), ctx.environmentNames(), null) : null,
      });
    } catch (e) {
      return { ok: false, problems: [e instanceof Error ? e.message : 'The catalogue could not be exported.'] };
    }
    const win = BrowserWindow.fromWebContents(event.sender);
    const service = (catalog.services[0] && catalog.services[0].name ? catalog.services[0].name : 'api-catalog').replace(/[^A-Za-z0-9._-]/g, '_');
    const choice = await dialog.showSaveDialog(win, {
      title: 'Export API catalogue',
      defaultPath: `api-catalog-${service}-${new Date().toISOString().slice(0, 10)}.${format}`,
      filters: format === 'csv' ? [{ name: 'CSV', extensions: ['csv'] }] : [{ name: 'API catalogue', extensions: ['json'] }],
    });
    if (choice.canceled || !choice.filePath) return { ok: false, cancelled: true };
    const body = format === 'csv' ? catalogExport.toCsv(catalog) : JSON.stringify(catalog, null, 2);
    fs.writeFileSync(choice.filePath, body, { mode: 0o600 });
    return { ok: true, path: choice.filePath, operations: catalog.operations.length };
  });

  ipcMain.handle('folder:pick', async () => {
    const picked = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    if (picked.canceled || picked.filePaths.length === 0) return { ok: false, cancelled: true };
    return { ok: true, path: picked.filePaths[0] };
  });

  // Scan rules: which annotations or decorators mark controllers, endpoints and parameters. Spring is the default.
  // `selection` says which preset each saved rule set came from, so Settings shows the same choice after a restart.
  function rulesView() {
    const savedHttp = ctx.scanRulesFile ? scanRules.load(ctx.scanRulesFile) : null;
    const savedGraphql = ctx.graphqlRulesFile ? scanRules.load(ctx.graphqlRulesFile) : null;
    const packs = ctx.rulePackPresets ? ctx.rulePackPresets() : { http: [], graphql: [] };
    const rules = scanRules.activeRules(savedHttp);
    const graphqlRules = scanRules.activeGraphqlRules(savedGraphql);
    const presets = [...Object.entries(scanRules.PRESETS).map(([id, p]) => ({ id, rules: scanRules.validate(p).value })), ...packs.http];
    const graphqlPresets = [...Object.entries(scanRules.GRAPHQL_PRESETS).map(([id, p]) => ({ id, rules: scanRules.validate(p).value })), ...packs.graphql];
    const remembered = selectionStore.read(ctx.scanRulesSelectionFile);
    const explicitHttp = Boolean(savedHttp && savedHttp.kind !== 'graphql');
    const explicitGraphql = scanRules.hasSavedGraphqlRules(savedGraphql);
    const http = selectionStore.describe({ kind: 'http', saved: explicitHttp ? savedHttp : null, active: rules, presets, remembered: remembered.http.presetId });
    const graphql = selectionStore.describe({ kind: 'graphql', saved: explicitGraphql ? savedGraphql : null, active: graphqlRules, presets: graphqlPresets, remembered: remembered.graphql.presetId });
    const last = remembered.exists ? remembered.last : (explicitGraphql && !explicitHttp ? 'graphql' : 'http');
    return { rules, presets, graphqlRules, graphqlPresets, selection: { last, http, graphql } };
  }
  ipcMain.handle('scanRules:get', () => rulesView());
  ipcMain.handle('scanRules:save', (_event, input) => {
    if (!ctx.scanRulesFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const isGraphql = Boolean(input && input.rules && input.rules.kind === 'graphql');
    if (isGraphql && !ctx.graphqlRulesFile) return { ok: false, problems: ['The app is not ready yet.'] };
    const saved = scanRules.save(isGraphql ? ctx.graphqlRulesFile : ctx.scanRulesFile, input && input.rules);
    if (saved.problems.length > 0) return { ok: false, problems: saved.problems };
    // The preset the user loaded is remembered with the rules (an empty id means "custom rules, worked out from the content").
    const presetId = input && typeof input.presetId === 'string' ? input.presetId : '';
    try { selectionStore.write(ctx.scanRulesSelectionFile, isGraphql ? 'graphql' : 'http', presetId); } catch { /* the rules are saved; only the remembered choice is not */ }
    return { ...rulesView(), ok: true, rules: saved.value };
  });
  // Looks at a project folder and says which GraphQL rules fit it, without scanning. Used by "Detect from a folder".
  ipcMain.handle('scanRules:suggest', async (_event, input) => {
    const folder = input && typeof input.folder === 'string' ? input.folder.trim() : '';
    if (!path.isAbsolute(folder)) return { ok: false, problems: ['Choose the folder with Browse.'] };
    try {
      if (!fs.statSync(folder).isDirectory()) return { ok: false, problems: ['That is a file, not a folder.'] };
    } catch {
      return { ok: false, problems: ['The folder cannot be read.'] };
    }
    let found;
    try {
      found = await findProjectsOffThread(folder, ctx.scanRulesFile ? scanRules.load(ctx.scanRulesFile) : null, undefined);
    } catch (error) {
      return { ok: false, problems: [error && error.message ? error.message : 'The folder could not be read.'] };
    }
    const view = rulesView();
    const projects = found.projects.map((p) => ({
      name: p.name, path: p.path, operations: p.operations,
      graphql: p.graphql ? { ...p.graphql, current: view.selection.graphql.presetId, matchesCurrent: p.graphql.presetId === view.selection.graphql.presetId } : null,
    }));
    return { ok: true, projects, notes: found.notes, current: view.selection.graphql };
  });
};
