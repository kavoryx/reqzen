// Finds projects inside a parent folder, so the user can confirm them before a scan. Projects are grouped by build or
// manifest files, then source files are inspected with the built-in framework scanners and any configured custom rules.
const fs = require('fs');
const path = require('path');
const { scanSource, readNearFile, collectProjectConstants } = require('./sourceScanner');
const { activeRules, isSkippedPath } = require('./scanRules');
const { fileMatcher } = require('./githubScan');
const { SKIP_DIRS, MAX_FILE_BYTES } = require('./localScan');
const { readServiceName } = require('./springName');
const { readSpringProperties } = require('./springProperties');
const { detectGraphql, isCandidateFile } = require('./graphql/detect');
const { scanGraphqlFiles } = require('./graphql/scan');
const graphqlRulesLib = require('./graphql/rules');
const scanModeLib = require('./scanMode');

const MANIFEST = /^(pom\.xml|build\.gradle|build\.gradle\.kts|package\.json|go\.mod|pyproject\.toml|setup\.py|requirements\.txt|Pipfile|Cargo\.toml|composer\.json|.+\.csproj)$/i;
const MAX_DEPTH = 30; // Same as the scanner: a Java package path (src/main/java/com/company/product/area/...) is often 12 or more levels deep.
// Files are only listed during the walk, which is cheap, so the walk has a very high safety limit. Reading is what costs
// time, so the limit that matters is per project: one large project must not hide the projects after it. (Before, a
// single limit of 5,000 files for the whole parent folder silently dropped every project the walk reached late.)
const MAX_WALK_FILES = 200000;
const MAX_FILES_PER_PROJECT = 6000;

/** The project a file belongs to when no manifest is above it: the folder before its src folder, else its top-level folder. */
function looseProjectKey(rel) {
  const parts = rel.split('/');
  const src = parts.indexOf('src');
  if (src === 0) return '';
  if (src > 0) return parts.slice(0, src).join('/');
  return parts.length > 1 ? parts[0] : '';
}

/** One walk of the tree: the matching files, and the folders that hold a manifest (relative paths, "/" separators). */
function scanTree(root, rules, matchFile) {
  const files = [];
  let walkLimitReached = false;
  const manifests = new Map();
  const stack = [{ dir: root, rel: '', depth: 0 }];
  while (stack.length > 0) {
    const { dir, rel, depth } = stack.pop();
    if (depth > MAX_DEPTH) continue;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.') && !isSkippedPath(rules, `${childRel}/`)) {
          stack.push({ dir: path.join(dir, e.name), rel: childRel, depth: depth + 1 });
        }
      } else if (e.isFile()) {
        if (MANIFEST.test(e.name) && !manifests.has(rel)) manifests.set(rel, e.name);
        if (matchFile(e.name) && !isSkippedPath(rules, childRel)) {
          if (files.length < MAX_WALK_FILES) files.push({ abs: path.join(dir, e.name), rel: childRel });
          else walkLimitReached = true;
        }
      }
    }
  }
  return { files, manifests, walkLimitReached };
}

/** The endpoints in one file, or 0 when it cannot be read. */
function scanFile(file, serviceName, rules, properties, constants) {
  try {
    if (fs.statSync(file.abs).size > MAX_FILE_BYTES) return { operations: 0, controllers: 0, language: '', framework: '' };
    const text = fs.readFileSync(file.abs, 'utf8');
    const scanned = scanSource(text, { file: file.rel, serviceName, serviceId: 'preview', rules, properties, constants, readNear: readNearFile(file.abs) });
    return { operations: scanned.operations.length, controllers: scanned.controllers.length, language: scanned.language, framework: scanned.framework };
  } catch {
    return { operations: 0, controllers: 0, language: '', framework: '' };
  }
}

function readText(abs) {
  try {
    if (fs.statSync(abs).size > MAX_FILE_BYTES) return null;
    return fs.readFileSync(abs, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return null;
  }
}

/**
 * Whether one project is a GraphQL service, and how many operations the suggested rules find in it. A GraphQL project
 * often has no REST controller at all, so without this it was listed as "no endpoints" and never scanned.
 * Returns null when there is no GraphQL evidence.
 */
function inspectGraphql(root, key, group, serviceName) {
  const texts = [];
  for (const f of group.files) {
    if (!isCandidateFile(path.basename(f.rel))) continue;
    const text = readText(f.abs);
    if (text !== null) texts.push({ path: f.rel, text });
  }
  const buildFiles = [];
  if (group.manifestRel !== null && group.manifest) {
    const text = readText(path.join(root, group.manifestRel, group.manifest));
    if (text !== null) buildFiles.push({ path: group.manifest, text });
  }
  const found = detectGraphql({ files: texts, buildFiles });
  if (!found.detected) return null;
  const preset = graphqlRulesLib.GRAPHQL_PRESETS[found.presetId];
  const rules = preset ? graphqlRulesLib.validate(preset).value : null;
  let operations = 0;
  if (rules) {
    try {
      // Paths inside a project are relative to the project folder, as in a real scan.
      const base = key ? `${key}/` : '';
      const relative = texts.map((t) => ({ path: base && t.path.startsWith(base) ? t.path.slice(base.length) : t.path, text: t.text }));
      const scanned = scanGraphqlFiles({ files: relative, rules, serviceName, serviceId: 'preview' });
      if (scanned.report) operations = scanned.report.counts.query + scanned.report.counts.mutation + scanned.report.counts.subscription;
    } catch {
      operations = 0;
    }
  }
  const language = found.stack === 'nestjs' ? 'TypeScript' : found.stack === 'kotlin' ? 'Kotlin' : found.stack === 'sdl' ? '' : 'Java';
  return { stack: found.stack, presetId: found.presetId, name: found.name, confidence: found.confidence, reason: found.reason, operations, language };
}

/** One sentence on why a folder gave no endpoints. */
function explainEmpty(item) {
  const where = item.path || item.name;
  if (item.sourceFiles === 0) return `${where}: ${item.buildFile || 'a project file'} was found, but no source files the active scan rules read (check Settings > Scan rules).`;
  if (item.controllerClasses === 0) return `${where}: ${item.sourceFiles} source file(s) read, but no controller class (@RestController or @Controller) was found.`;
  return `${where}: ${item.controllerClasses} controller class(es) found, but none has an endpoint mapping (@GetMapping, @PostMapping, @RequestMapping and so on).`;
}

/**
 * Projects under root include their detected languages and frameworks. `manifest` is the project-list display label;
 * `buildFile` retains the actual manifest filename.
 * `notes` says how many folders without endpoints were left out.
 */
function findProjects(root, savedRules, { scanMode } = {}) {
  // Automatic (the default) reads every file the built-in rules cover, so a folder with Java, GraphQL and other
  // languages is seen as what it is; "chosen" reads only what the chosen rules cover.
  const setup = scanModeLib.restSetup(savedRules, scanModeLib.normalize(scanMode));
  const rules = setup.rules;
  // GraphQL services have schema and config files the REST rules never list, so those are collected as well.
  const restMatch = setup.matchFile;
  const { files, manifests, walkLimitReached } = scanTree(root, setup.skipRules, (name) => restMatch(name) || isCandidateFile(name));
  const notes = [];
  if (walkLimitReached) notes.push(`More than ${MAX_WALK_FILES} files were found; the rest were not listed. Choose a smaller parent folder.`);
  const candidates = [...manifests.keys()];

  // Each file belongs to the deepest manifest folder above it. Files under no manifest are grouped by top-level folder.
  const groups = new Map();
  for (const file of files) {
    let owner = null;
    for (const c of candidates) {
      if ((c === '' || file.rel.startsWith(`${c}/`)) && (owner === null || c.length > owner.length)) owner = c;
    }
    const key = owner !== null ? owner : looseProjectKey(file.rel);
    if (!groups.has(key)) groups.set(key, { manifest: owner !== null ? manifests.get(owner) || '' : '', manifestRel: owner, files: [] });
    groups.get(key).files.push(file);
  }

  const projects = [];
  let withoutEndpoints = 0;
  const trimmed = [];
  const empty = [];
  for (const [key, group] of groups) {
    const name = readServiceName(path.join(root, key)) || (key === '' ? path.basename(root) : path.basename(key));
    const properties = readSpringProperties(path.join(root, key));
    // A very large project keeps its first files only; the rest of the parent folder is still read in full.
    if (group.files.length > MAX_FILES_PER_PROJECT) {
      trimmed.push(name);
      group.files = group.files.slice(0, MAX_FILES_PER_PROJECT);
    }
    const constants = collectProjectConstants(group.files);
    let operations = 0;
    let controllerClasses = 0;
    let sourceFiles = 0;
    const languages = new Set();
    const frameworks = new Set();
    for (const f of group.files) {
      if (!restMatch(path.basename(f.rel))) continue;
      const scanned = scanFile(f, name, rules, properties, constants);
      sourceFiles++;
      controllerClasses += scanned.controllers || 0;
      operations += scanned.operations;
      if (scanned.language && scanned.operations > 0) languages.add(scanned.language);
      if (scanned.framework && scanned.operations > 0) frameworks.add(scanned.framework);
    }
    const graphql = inspectGraphql(root, key, group, name);
    if (graphql) {
      operations += graphql.operations;
      frameworks.add('GraphQL');
      if (graphql.language) languages.add(graphql.language);
    }
    if (operations === 0) {
      withoutEndpoints++;
      empty.push({ name, path: key, buildFile: group.manifest, sourceFiles, controllerClasses });
      continue;
    }
    // What the project is made of, so the preview can show it and let a part be left out: REST endpoints and GraphQL.
    const restOperations = operations - (graphql ? graphql.operations : 0);
    const restFrameworks = [...frameworks].filter((name) => name !== 'GraphQL');
    // Only Automatic mode can leave a part out; "only the rules I choose" scans with the chosen rules for the whole project.
    const stacks = [];
    if (setup.mode === scanModeLib.AUTOMATIC && restOperations > 0) stacks.push({ id: 'rest', label: restFrameworks.join(' · ') || 'REST', operations: restOperations });
    if (setup.mode === scanModeLib.AUTOMATIC && graphql) stacks.push({ id: 'graphql', label: `GraphQL${graphql.name ? ` (${graphql.name})` : ''}`, operations: graphql.operations });
    const stackLabel = [group.manifest, ...languages, ...frameworks].filter(Boolean).join(' · ');
    projects.push({
      path: key,
      name,
      manifest: stackLabel,
      buildFile: group.manifest,
      languages: [...languages].sort(),
      frameworks: [...frameworks].sort(),
      files: group.files.length,
      operations,
      stacks,
      absolute: path.join(root, key),
      ...(graphql ? { graphql } : {}),
    });
  }
  projects.sort((a, b) => a.path.localeCompare(b.path));
  if (withoutEndpoints > 0) notes.push(`${withoutEndpoints} folder(s) with no endpoints were left out.`);
  if (trimmed.length > 0) notes.push(`${trimmed.join(', ')}: more than ${MAX_FILES_PER_PROJECT} files, so only the first ${MAX_FILES_PER_PROJECT} were read for this list.`);
  // When nothing was found, say what was looked at, so the reason is visible instead of a bare "no projects".
  const reasons = projects.length === 0 ? empty.filter((e) => e.sourceFiles > 0 || e.buildFile).slice(0, 3).map(explainEmpty) : [];
  return { projects, notes, ...(reasons.length ? { reasons } : {}) };
}

module.exports = { findProjects, scanTree, MANIFEST };
