// GraphQL scan rules (step S21): validation of rule sets with kind "graphql" and the built-in presets.
// validate() never throws: it returns { problems, value } like the HTTP validator in lib/scanRules.js.
const fs = require('fs');
const path = require('path');
const { checkRegex } = require('../safeRegex');

const MAX_ITEMS = 100;
const IDENT = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
const TYPE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/;
const VISIBILITIES = ['HIDDEN', 'INTERNAL'];
const OPERATION_TYPES = ['query', 'mutation', 'subscription'];
const DESCRIPTION_SOURCES = ['blockString', 'hashComment'];
const DOC_SOURCES = ['javadoc', 'kdoc', 'tsdoc'];
const NAME_TRANSFORMS = ['none', 'lowerFirst'];

const isIdent = (v) => typeof v === 'string' && IDENT.test(v);
const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const list = (v) => (Array.isArray(v) ? v : []);
const identOrNull = (v) => (isIdent(v) ? v : null);

/**
 * Rule files are written for people who know Perl-style patterns, so a leading "(?i)" means "ignore case".
 * JavaScript has no inline flags: strip it and pass the flag separately.
 */
function splitPattern(source) {
  const text = String(source == null ? '' : source);
  return text.startsWith('(?i)') ? { source: text.slice(4), flags: 'i' } : { source: text, flags: '' };
}
function compilePattern(source) {
  const { source: body, flags } = splitPattern(source);
  return new RegExp(body, flags);
}

function checkPattern(source, label, problems) {
  const { source: body, flags } = splitPattern(source);
  const checked = checkRegex(body, flags);
  if (!checked.ok) problems.push(checked.reason === 'Not a valid regular expression.' ? `${label} is not a valid regular expression.` : `${label} cannot be used. ${checked.reason}`);
}

function limit(items, label, problems) {
  if (items.length > MAX_ITEMS) problems.push(`${label}: at most ${MAX_ITEMS} items.`);
  return items.slice(0, MAX_ITEMS);
}

function identList(raw, label, problems) {
  const items = limit(list(raw), label, problems);
  if (!items.every(isIdent)) problems.push(`${label} must be names.`);
  return items.filter(isIdent);
}

function extensionList(raw, label, problems) {
  const items = list(raw);
  if (items.length === 0 || items.length > 20 || items.some((e) => typeof e !== 'string' || !/^\.[A-Za-z0-9]{1,10}$/.test(e))) {
    problems.push(`${label} must be extensions such as .graphqls or .java.`);
    return items.filter((e) => typeof e === 'string' && /^\.[A-Za-z0-9]{1,10}$/.test(e)).map((e) => e.toLowerCase()).slice(0, 20);
  }
  return items.map((e) => e.toLowerCase());
}

function validateSchema(raw, problems) {
  const s = raw && typeof raw === 'object' ? raw : {};
  if (!raw || typeof raw !== 'object') problems.push('Add a "schema" section.');
  const fileExtensions = extensionList(s.fileExtensions, 'Schema file types', problems);
  const includePaths = limit(list(s.includePaths), 'Schema folders', problems).filter((p) => typeof p === 'string' && p.length <= 200 && !p.includes('..'));
  const skipPathPattern = str(s.skipPathPattern);
  if (skipPathPattern) checkPattern(skipPathPattern, 'The "skip folders" pattern', problems);
  const rootTypes = s.rootTypes && typeof s.rootTypes === 'object' ? s.rootTypes : {};
  if (!isIdent(rootTypes.query)) problems.push('The query root type name is empty (usually "Query").');
  for (const key of ['mutation', 'subscription']) {
    if (rootTypes[key] && !TYPE_NAME.test(String(rootTypes[key]))) problems.push(`The ${key} root type must be a name.`);
  }
  const sources = list(s.descriptionSources);
  if (!sources.every((x) => DESCRIPTION_SOURCES.includes(x))) problems.push(`Description sources must be ${DESCRIPTION_SOURCES.join(' or ')}.`);
  const internalMarkers = [];
  for (const m of limit(list(s.internalMarkers), 'Internal markers', problems)) {
    if (!m || typeof m.commentPattern !== 'string' || !VISIBILITIES.includes(m.visibility)) { problems.push('Each internal marker needs a comment pattern and HIDDEN or INTERNAL.'); continue; }
    const pattern = m.commentPattern.trim().slice(0, 200);
    checkPattern(pattern, 'An internal-marker pattern', problems);
    internalMarkers.push({ commentPattern: pattern, visibility: m.visibility });
  }
  return {
    fileExtensions,
    includePaths: includePaths.map((p) => p.trim()),
    skipPathPattern,
    rootTypes: { query: str(rootTypes.query, 100), mutation: str(rootTypes.mutation, 100), subscription: str(rootTypes.subscription, 100) },
    honourExtendType: s.honourExtendType !== false,
    descriptionSources: sources.filter((x) => DESCRIPTION_SOURCES.includes(x)),
    internalMarkers,
  };
}

function validateOperation(op, problems, label) {
  if (!op || typeof op !== 'object' || !OPERATION_TYPES.includes(op.type) || !(isIdent(op.annotation) || isIdent(op.marker))) {
    problems.push(`${label}: each entry needs a name (annotation or marker) and a type of query, mutation or subscription.`);
    return null;
  }
  const out = { type: op.type, fieldArgument: identOrNull(op.fieldArgument), fieldFallback: op.fieldFallback === 'methodName' ? 'methodName' : null };
  if (isIdent(op.annotation)) out.annotation = op.annotation; else out.marker = op.marker;
  return out;
}

function validateResolvers(raw, problems) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object') { problems.push('"resolvers" must be a section.'); return null; }
  const fileExtensions = extensionList(raw.fileExtensions, 'Resolver file types', problems);
  const skipFilePattern = str(raw.skipFilePattern);
  if (skipFilePattern) checkPattern(skipFilePattern, 'The "skip files" pattern', problems);
  const classMarkers = identList(raw.classMarkers, 'Resolver class markers', problems);
  const operationsRaw = limit(list(raw.operations), 'Operation markers', problems);
  if (operationsRaw.length === 0) problems.push('Resolvers are listed but no operation markers are given (for example DgsQuery).');
  const operations = operationsRaw.map((op) => validateOperation(op, problems, 'Operation marker')).filter(Boolean);
  const fieldFetchers = [];
  for (const f of limit(list(raw.fieldFetchers), 'Field fetchers', problems)) {
    if (!f || !isIdent(f.annotation)) { problems.push('Each field fetcher needs an annotation name.'); continue; }
    fieldFetchers.push({ annotation: f.annotation, parentTypeArgument: identOrNull(f.parentTypeArgument), fieldArgument: identOrNull(f.fieldArgument), fieldFallback: f.fieldFallback === 'methodName' ? 'methodName' : null });
  }
  let fieldConstantResolution = null;
  if (raw.fieldConstantResolution) {
    const c = raw.fieldConstantResolution;
    if (!NAME_TRANSFORMS.includes(c.nameTransform)) problems.push(`The constant name transform must be ${NAME_TRANSFORMS.join(' or ')}.`);
    if (!isIdent(c.holder)) problems.push('The constants holder must be a name.');
    fieldConstantResolution = { holder: str(c.holder, 100), queryPrefix: str(c.queryPrefix, 100), typeNamePattern: str(c.typeNamePattern, 100), nameTransform: NAME_TRANSFORMS.includes(c.nameTransform) ? c.nameTransform : 'none' };
  }
  const argumentAnnotations = [];
  for (const a of limit(list(raw.argumentAnnotations), 'Argument markers', problems)) {
    if (!a || !isIdent(a.annotation)) { problems.push('Each argument marker needs an annotation name.'); continue; }
    argumentAnnotations.push({ annotation: a.annotation, nameArgument: identOrNull(a.nameArgument), nameFallback: a.nameFallback === 'parameterName' ? 'parameterName' : null });
  }
  const nullability = raw.nullabilityAnnotations && typeof raw.nullabilityAnnotations === 'object' ? raw.nullabilityAnnotations : {};
  const permissions = [];
  for (const p of limit(list(raw.permissions), 'Permission markers', problems)) {
    if (!p || !isIdent(p.annotation)) { problems.push('Each permission marker needs an annotation name.'); continue; }
    const valuePatterns = limit(list(p.valuePatterns), 'Permission value patterns', problems).map((x) => str(x));
    const dynamicPatterns = limit(list(p.dynamicPatterns), 'Dynamic permission patterns', problems).map((x) => str(x));
    for (const pattern of valuePatterns) checkPattern(pattern, 'A permission value pattern', problems);
    for (const pattern of dynamicPatterns) checkPattern(pattern, 'A dynamic permission pattern', problems);
    permissions.push({ annotation: p.annotation, valuePatterns, dynamicPatterns });
  }
  const visibilityMarkers = [];
  for (const v of limit(list(raw.visibilityMarkers), 'Visibility markers', problems)) {
    if (!v || !isIdent(v.annotation) || !VISIBILITIES.includes(v.visibility)) { problems.push('Each visibility marker needs a name and HIDDEN or INTERNAL.'); continue; }
    visibilityMarkers.push({ annotation: v.annotation, visibility: v.visibility });
  }
  const docSources = list(raw.docSources);
  if (!docSources.every((x) => DOC_SOURCES.includes(x))) problems.push(`Documentation sources must be ${DOC_SOURCES.join(', ')}.`);
  const out = {
    fileExtensions, skipFilePattern, classMarkers, operations, fieldFetchers, fieldConstantResolution, argumentAnnotations,
    nullabilityAnnotations: { required: identList(nullability.required, 'Required markers', problems), optional: identList(nullability.optional, 'Optional markers', problems) },
    permissions,
    dataLoaderMarkers: identList(raw.dataLoaderMarkers, 'Data loader markers', problems),
    deprecatedMarkers: identList(raw.deprecatedMarkers, 'Deprecation markers', problems),
    visibilityMarkers,
    docSources: docSources.filter((x) => DOC_SOURCES.includes(x)),
  };
  if (raw.confidence === 'best-effort') out.confidence = 'best-effort';
  return out;
}

function validateEndpoint(raw, problems) {
  const e = raw && typeof raw === 'object' ? raw : {};
  const defaultPath = str(e.defaultPath === undefined ? '/graphql' : e.defaultPath);
  if (!defaultPath.startsWith('/') || /\s|\.\./.test(defaultPath)) problems.push('The default endpoint path must start with "/".');
  const propertyKeys = limit(list(e.propertyKeys), 'Endpoint property keys', problems).filter((k) => typeof k === 'string' && /^[A-Za-z0-9_.-]{1,100}$/.test(k));
  const propertyFiles = limit(list(e.propertyFiles), 'Property files', problems).filter((f) => typeof f === 'string' && /^[A-Za-z0-9_.*-]{1,100}$/.test(f) && !f.includes('..'));
  return { defaultPath, propertyKeys, propertyFiles, tryTrailingSlash: e.tryTrailingSlash !== false };
}

function validateSelection(raw, problems) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const depth = s.defaultDepth === undefined ? 2 : s.defaultDepth;
  if (!Number.isInteger(depth) || depth < 1 || depth > 6) problems.push('The default selection depth must be a whole number from 1 to 6.');
  const maxFields = s.maxFields === undefined ? 200 : s.maxFields;
  if (!Number.isInteger(maxFields) || maxFields < 1 || maxFields > 1000) problems.push('The maximum number of selected fields must be from 1 to 1000.');
  return { defaultDepth: Number.isInteger(depth) ? Math.min(6, Math.max(1, depth)) : 2, autoUnwrap: identList(s.autoUnwrap, 'Auto-unwrap fields', problems), maxFields: Number.isInteger(maxFields) ? Math.min(1000, Math.max(1, maxFields)) : 200 };
}

/** Checks a rule set of kind "graphql". Returns the problems and a cleaned copy. */
function validate(input) {
  const problems = [];
  const r = input && typeof input === 'object' ? input : {};
  const name = str(r.name, 80);
  if (name === '') problems.push('Give the rule set a name.');
  const schema = validateSchema(r.schema, problems);
  const resolvers = validateResolvers(r.resolvers, problems);
  const endpoint = validateEndpoint(r.endpoint, problems);
  const transport = r.transport && typeof r.transport === 'object' ? r.transport : {};
  const method = transport.method === undefined ? 'POST' : transport.method;
  if (method !== 'POST' && method !== 'GET') problems.push('The GraphQL transport method must be POST or GET.');
  const selection = validateSelection(r.selection, problems);
  const value = {
    kind: 'graphql', name, schema, resolvers, endpoint,
    transport: { method: method === 'GET' ? 'GET' : 'POST', contentType: 'application/json', bodyShape: '{query,variables,operationName}' },
    selection,
  };
  return { problems, value };
}

// Built-in presets: one JSON file per preset, validated at load time by the tests.
const PRESET_DIR = path.join(__dirname, '..', 'rules', 'graphql');
function loadPresets() {
  const presets = {};
  for (const file of fs.readdirSync(PRESET_DIR).filter((f) => f.endsWith('.json')).sort()) {
    presets[path.basename(file, '.json')] = JSON.parse(fs.readFileSync(path.join(PRESET_DIR, file), 'utf8'));
  }
  return presets;
}
const GRAPHQL_PRESETS = loadPresets();

module.exports = { validate, compilePattern, splitPattern, GRAPHQL_PRESETS, MAX_ITEMS };
