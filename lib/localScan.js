// Scans source files in folders on this computer, with the same rules, limits and report as the GitHub scan. Symbolic
// links are not followed, and common dependency or build folders are skipped. Only supported source files are read.
const fs = require('fs');
const path = require('path');
const { scanSource, sourceExtensions, readNearFile, collectProjectConstants } = require('./sourceScanner');
const { activeRules, activeGraphqlRules, isSkippedPath } = require('./scanRules');
const { fileMatcher, assembleCatalog, serviceFor } = require('./githubScan');
const { scanGraphqlFiles, graphqlFileMatcher } = require('./graphql/scan');
const { detectGraphql, stackOfRules, isCandidateFile } = require('./graphql/detect');
const graphqlRulesLib = require('./graphql/rules');

const MAX_FILE_BYTES = 512 * 1024;
// Per source (one project when chosen from the project list). The project list reads up to 6,000 files per project.
const MAX_FILES = 10000;
const MAX_DEPTH = 30; // a Java package path under src/main/java is often 12 or more levels deep
const { readServiceName, GENERIC_FOLDERS } = require('./springName');
const { readSpringProperties } = require('./springProperties');
const scanMode = require('./scanMode');

// A byte order mark (added by some Windows editors) would be read as part of the first word of a file.
const stripBom = (text) => (typeof text === 'string' && text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text);

const SKIP_DIRS = new Set(['node_modules', '.git', 'target', 'build', 'dist', 'out', 'bin', 'obj', '.idea', '.gradle', '__pycache__']);

// Rule patterns may start with "(?i)" (ignore case); isSkippedPath uses plain RegExp, so that prefix is removed here.
function toJsPattern(pattern) {
  return String(pattern).replace(/^\(\?i\)/, '');
}

/**
 * Lists the files under a folder that match the rules. Returns { files: [{abs, rel}], notes }. Relative paths use "/".
 */
function walk(root, matchFile, rules) {
  const files = [];
  const notes = [];
  const stack = [{ dir: root, depth: 0 }];
  while (stack.length > 0) {
    const { dir, depth } = stack.pop();
    if (depth > MAX_DEPTH) { notes.push('Some folders are nested too deeply and were skipped.'); continue; }
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      notes.push(`A folder could not be read: ${path.relative(root, dir) || '.'}`);
      continue;
    }
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) {
        const rel = path.relative(root, abs).split(path.sep).join('/');
        if (!SKIP_DIRS.has(e.name) && !isSkippedPath(rules, `${rel}/`)) stack.push({ dir: abs, depth: depth + 1 });
      } else if (e.isFile() && matchFile(e.name) && !isSkippedPath(rules, path.relative(root, abs))) {
        if (files.length >= MAX_FILES) {
          notes.push(`More than ${MAX_FILES} matching files; the rest were skipped.`);
          return { files, notes };
        }
        files.push({ abs, rel: path.relative(root, abs).split(path.sep).join('/') });
      }
    }
  }
  return { files, notes };
}

/**
 * For a parent folder that holds many projects: one source per child folder that has matching files, named after that
 * child. A source that is not split, or is not a folder, is returned as it is.
 */
function expandProjects(source, rules, setup = null) {
  if (!source.split) return [source];
  let entries;
  try {
    entries = fs.readdirSync(source.folder, { withFileTypes: true });
  } catch {
    return [source];
  }
  const matchFile = setup ? setup.matchFile : fileMatcher(rules);
  const projects = entries
    .filter((e) => e.isDirectory() && !SKIP_DIRS.has(e.name) && !e.name.startsWith('.'))
    .map((e) => {
      const folder = path.join(source.folder, e.name);
      return { folder, service: readServiceName(folder) || e.name, label: `${source.label || source.folder}/${e.name}` };
    })
    .filter((p) => walk(p.folder, matchFile, setup ? setup.skipRules : rules).files.length > 0);
  return projects.length > 0 ? projects : [source];
}

/** The service name for a folder given no name: spring.application.name, else the folder name (skipping src/main). */
function serviceFromFolder(folder) {
  const spring = readServiceName(folder);
  if (spring) return spring;
  const parts = path.resolve(folder).split(path.sep).filter(Boolean);
  while (parts.length > 1 && GENERIC_FOLDERS.has(parts[parts.length - 1])) parts.pop();
  return parts[parts.length - 1] || '';
}

/**
 * Picks the GraphQL rules for one project. With `auto` (the user never chose GraphQL rules) the rules that fit what the
 * project uses are applied; a rule set the user chose is kept, and a better fit is only suggested.
 * Returns { rules, info } where info = { used, source, detected, suggestion }.
 */
function chooseGraphqlRules(given, files, auto) {
  const detected = detectGraphql({ files });
  const givenStack = stackOfRules(given);
  const better = detected.detected && detected.stack !== 'sdl' && givenStack !== null && givenStack !== detected.stack;
  const preset = better ? graphqlRulesLib.GRAPHQL_PRESETS[detected.presetId] : null;
  const fitted = preset ? graphqlRulesLib.validate(preset).value : null;
  const detectedInfo = detected.detected ? { stack: detected.stack, presetId: detected.presetId, name: detected.name, confidence: detected.confidence, reason: detected.reason } : null;
  if (better && fitted && auto) {
    return { rules: fitted, info: { used: fitted.name, source: 'auto-detected', presetId: detected.presetId, detected: detectedInfo, suggestion: { presetId: detected.presetId, name: detected.name, reason: detected.reason, current: given.name, applied: true } } };
  }
  const suggestion = better && fitted ? { presetId: detected.presetId, name: detected.name, reason: detected.reason, current: given.name, applied: false } : null;
  return { rules: given, info: { used: given.name, source: auto ? 'default' : 'saved', presetId: null, detected: detectedInfo, suggestion } };
}

/**
 * Builds a catalog from folders. Each source is { folder: absolute path, service: name, label: text shown in the report }.
 * Returns { text, report } just like the GitHub scan.
 */
function buildFromFolders(sources, { rules: savedRules, graphqlRules, graphqlAuto = false, scanMode: modeInput } = {}) {
  // Automatic (the default) applies every rule that fits each project; "chosen" applies only the rules chosen in Settings.
  const mode = scanMode.normalize(modeInput);
  const setup = scanMode.restSetup(savedRules, mode);
  const rules = setup.rules;
  const matchFile = setup.matchFile;
  const automatic = mode === scanMode.AUTOMATIC;
  if (automatic) {
    graphqlAuto = true;
    // GraphQL is looked for in every project even when no GraphQL rules were given; each project then gets the rules that fit it.
    if (!graphqlRules) graphqlRules = activeGraphqlRules(null);
  }
  sources = sources.flatMap((s) => expandProjects(s, rules, setup));
  const report = { sources: [], operationCount: 0, problems: [], scanMode: mode, rulesUsed: { http: setup.label, graphql: graphqlRules && graphqlRules.kind === 'graphql' ? graphqlRules.name : '' }, ruleSuggestions: [] };
  const operations = [];
  const services = [];
  const serviceByName = new Map();
  const graphqlUsed = new Set();

  for (const src of sources) {
    const serviceName = String(src.service || '').trim() || serviceFromFolder(src.folder || '');
    const entry = { source: src.label || src.folder, service: serviceName, files: [], operations: 0, problems: [], languages: [], frameworks: [] };
    report.sources.push(entry);
    let stat;
    try {
      stat = fs.statSync(src.folder);
    } catch {
      entry.problems.push('The folder does not exist or cannot be read.');
      continue;
    }
    if (!stat.isDirectory()) {
      entry.problems.push('This is a file, not a folder. Choose the folder that holds the service.');
      continue;
    }
    if (!serviceName) {
      entry.problems.push('Give the service a name.');
      continue;
    }
    // Stacks the person left out for this project in the preview are not read at all.
    const exclude = scanMode.cleanExclude(src.exclude);
    entry.excluded = exclude;
    const found = exclude.includes('rest') ? { files: [], notes: [] } : walk(src.folder, matchFile, setup.skipRules);
    entry.problems.push(...found.notes);
    if (found.files.length === 0 && !exclude.includes('rest')) entry.problems.push(`No files with the extensions ${sourceExtensions(rules).join(', ')} were found in this folder.`);

    const serviceId = serviceFor(serviceName, serviceByName, services);
    const properties = readSpringProperties(src.folder);
    const constants = collectProjectConstants(found.files);
    for (const f of found.files) {
      const fileReport = { path: f.rel, status: 'skipped', operations: 0, problems: [] };
      entry.files.push(fileReport);
      let text;
      try {
        const size = fs.statSync(f.abs).size;
        if (size > MAX_FILE_BYTES) {
          fileReport.problems.push('Larger than 512 KB, skipped.');
          continue;
        }
        text = stripBom(fs.readFileSync(f.abs, 'utf8'));
      } catch {
        fileReport.problems.push('The file could not be read.');
        continue;
      }
      const scanned = scanSource(text, { file: f.rel, serviceName, serviceId, rules, properties, constants, readNear: readNearFile(f.abs) });
      fileReport.language = scanned.language;
      fileReport.framework = scanned.framework;
      if (scanned.language && !entry.languages.includes(scanned.language)) entry.languages.push(scanned.language);
      if (scanned.framework && !entry.frameworks.includes(scanned.framework)) entry.frameworks.push(scanned.framework);
      if (scanned.controllers.length === 0 && scanned.operations.length === 0) {
        fileReport.status = 'no controller';
        continue;
      }
      fileReport.status = 'loaded';
      fileReport.controllers = scanned.controllers;
      fileReport.operations = scanned.operations.length;
      fileReport.problems.push(...scanned.problems);
      operations.push(...scanned.operations);
    }
    // GraphQL: a second pass over the same folder with the GraphQL rule set. A project with no schema adds nothing.
    if (graphqlRules && graphqlRules.kind === 'graphql' && !exclude.includes('graphql')) {
      const gqlFiles = [];
      // Every file a GraphQL stack could use is read, so the project can be recognised even when the rules are for another stack.
      const matchGraphql = graphqlFileMatcher(graphqlRules);
      const gqlWalk = walk(src.folder, (name) => matchGraphql(name) || isCandidateFile(name), { skipPathPattern: graphqlRules.schema.skipPathPattern ? toJsPattern(graphqlRules.schema.skipPathPattern) : '' });
      for (const f of gqlWalk.files) {
        try {
          if (fs.statSync(f.abs).size > MAX_FILE_BYTES) continue;
          gqlFiles.push({ path: f.rel, text: stripBom(fs.readFileSync(f.abs, 'utf8')) });
        } catch { /* unreadable files are skipped */ }
      }
      // Automatic: a project with no sign of GraphQL is left alone, so a default preset never reports rules it did not use.
      const nothingToScan = automatic && stackOfRules(graphqlRules) !== null && !detectGraphql({ files: gqlFiles }).detected;
      const chosen = nothingToScan ? null : chooseGraphqlRules(graphqlRules, gqlFiles, graphqlAuto);
      if (chosen === null) { entry.operations = entry.files.reduce((n, f) => n + f.operations, 0); entry.problems.push(...entry.files.flatMap((f) => f.problems.map((p) => `${f.path}: ${p}`))); continue; }
      const gql = scanGraphqlFiles({ files: gqlFiles, rules: chosen.rules, serviceName, serviceId });
      entry.graphqlRules = chosen.info;
      graphqlUsed.add(chosen.info.used);
      if (chosen.info.suggestion) report.ruleSuggestions.push({ service: serviceName, ...chosen.info.suggestion });
      if (gql.report) {
        entry.graphql = gql.report;
        operations.push(...gql.operations);
        // The builder needs the types behind the operations (input fields, return fields): kept on the service.
        const svc = services.find((x) => x.serviceId === serviceId);
        if (svc && gql.schema) svc.graphqlSchema = gql.schema;
      }
    }
    entry.operations = entry.files.reduce((n, f) => n + f.operations, 0) + (entry.graphql ? entry.graphql.counts.query + entry.graphql.counts.mutation + entry.graphql.counts.subscription : 0);
    entry.problems.push(...entry.files.flatMap((f) => f.problems.map((p) => `${f.path}: ${p}`)));
  }
  if (graphqlUsed.size > 0) report.rulesUsed.graphql = [...graphqlUsed].join(', ');
  return assembleCatalog(services, operations, report);
}

module.exports = { chooseGraphqlRules, stripBom, serviceFromFolder, buildFromFolders, expandProjects, walk, MAX_FILE_BYTES, SKIP_DIRS };
