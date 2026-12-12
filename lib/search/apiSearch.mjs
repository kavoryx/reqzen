const STOP = new Set(['a', 'an', 'the', 'to', 'for', 'of', 'with', 'by', 'in', 'on', 'and', 'or', 'from', 'api', 'endpoint', 'please', 'show', 'me', 'all']);
const ACTIONS = {
  get: ['GET'], fetch: ['GET'], find: ['GET'], retrieve: ['GET'], list: ['GET'], read: ['GET'],
  create: ['POST'], add: ['POST'], post: ['POST'],
  update: ['PUT', 'PATCH'], edit: ['PUT', 'PATCH'], put: ['PUT'], patch: ['PATCH'],
  delete: ['DELETE'], remove: ['DELETE'],
};
const METHOD_NAMES = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);
const IDENTIFIER_VALUES = /\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|[0-9a-z]+[0-9][0-9a-z_-]{15,})\b/gi;
const LABELLED_IDENTIFIER_VALUES = /\b[a-z][a-z0-9_-]*id\b\s*(?:(?:=|:|\bis\b)\s*)?["']?[a-z0-9][a-z0-9._:/-]*["']?/gi;
export const DEFAULT_SEARCH_INSTRUCTIONS = [
  'Prioritize the requested action and its matching HTTP method.',
  'Distinguish collection requests ("all" or "list") from single-resource requests ("one", "single", or "by ID").',
  'Match the requested entity and API version to the operation path.',
  '',
  'Equivalent entity names (optional; one comma-separated or =-separated group per line):',
].join('\n');
export const DEFAULT_SEARCH_OPTIONS = Object.freeze({
  enforceIntent: true,
  strictEntity: true,
  distinguishGetAll: true,
  entityGroups: [],
  instructions: DEFAULT_SEARCH_INSTRUCTIONS,
});

function stem(word) {
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

function directEntityMatch(entity, queryTerms) {
  if (!entity.length) return false;
  if (entity.length === 1) return queryTerms.some((term) => entity[0] === term
    || (term.length >= 3 && entity[0].startsWith(term)));
  return entity.every((word) => queryTerms.includes(word));
}

function words(value) {
  return String(value || '').replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9]+/g)?.map(stem) || [];
}

function entitiesAfterVersion(path) {
  const segments = String(path || '').split('/').filter(Boolean);
  const versionIndex = segments.findIndex((segment) => /^v\d+(?:\.\d+)*$/i.test(segment));
  const resourceSegments = versionIndex >= 0 ? segments.slice(versionIndex + 1)
    : segments.filter((segment) => !/^(?:api|rest)$/i.test(segment));
  const entities = resourceSegments
    .filter((segment) => !/[{}:]/.test(segment))
    .map(words)
    .filter((entity) => entity.length);
  return entities.length ? entities : [];
}

function entityMatches(entity, queryTerms, groups) {
  return entityGroupKeys(entity, queryTerms, groups).size > 0 || directEntityMatch(entity, queryTerms);
}

function normalizedPhrase(value) {
  return words(value).join(' ');
}

function entityGroupKeys(pathEntity, queryTerms, groups) {
  const entity = pathEntity.join(' ');
  const termText = queryTerms.join(' ');
  const keys = new Set();
  groups.forEach((group, index) => {
    const aliases = String(group).split(/[,=]/).map(normalizedPhrase).filter(Boolean);
    const entityMatches = aliases.some((alias) => entity === alias || entity.includes(` ${alias}`) || entity.startsWith(`${alias} `));
    const queryMatches = aliases.some((alias) => termText === alias || termText.includes(` ${alias} `) || termText.startsWith(`${alias} `) || termText.endsWith(` ${alias}`));
    if (entityMatches && queryMatches) keys.add(`group:${index}`);
  });
  return keys;
}

const optionsCache = { key: '', value: null };

function searchOptions(options) {
  const key = [options?.instructions, options?.enforceIntent, options?.strictEntity,
    options?.distinguishGetAll, JSON.stringify(options?.entityGroups ?? null)].join('\u0000');
  if (optionsCache.value && optionsCache.key === key) return optionsCache.value;
  const value = buildSearchOptions(options);
  optionsCache.key = key;
  optionsCache.value = value;
  return value;
}

function buildSearchOptions(options) {
  const instructions = typeof options?.instructions === 'string'
    ? options.instructions
    : DEFAULT_SEARCH_INSTRUCTIONS;
  return {
    enforceIntent: options?.enforceIntent !== false,
    strictEntity: options?.strictEntity !== false,
    distinguishGetAll: options?.distinguishGetAll !== false,
    entityGroups: [
      ...entityGroupsFromInstructions(instructions),
      ...(Array.isArray(options?.entityGroups) ? options.entityGroups : []),
    ],
  };
}

export function entityGroupsFromInstructions(instructions) {
  const lines = String(instructions || '').split(/\r?\n/);
  const heading = lines.findIndex((line) =>
    /^(?:equivalent(?:\s+entity)?\s+names|aliases?|alias\s+groups)\s*(?::|\()/i.test(line.trim()));
  if (heading < 0) return [];
  const inline = lines[heading].match(/^[^:(]+:\s*(.+)$/)?.[1] || '';
  return [...new Set([inline, ...lines.slice(heading + 1)]
    .map((line) => line.replace(/^\s*[-*]\s*/, '').trim())
    .filter((line) => /[,=]/.test(line))
    .map((line) => line.slice(0, 300))
    .filter(Boolean))].slice(0, 50);
}

export function inApiSearchScope(operation, serviceId, serviceName = '') {
  if (!serviceId) return true;
  return operation.serviceId === serviceId || Boolean(serviceName && operation.serviceName === serviceName);
}

const queryCache = { query: null, value: null };

function parsedQuery(query) {
  if (queryCache.value && queryCache.query === query) return queryCache.value;
  const value = parseQuery(query);
  queryCache.query = query;
  queryCache.value = value;
  return value;
}

function parseQuery(query) {
  const version = String(query).match(/\bv(\d+(?:\.\d+)*)\b/i)?.[1] || '';
  const raw = words(String(query)
    .replace(IDENTIFIER_VALUES, ' ')
    .replace(LABELLED_IDENTIFIER_VALUES, ' ')
    .replace(/\b[a-z][a-z0-9_]*id\b/gi, ' ')
    .replace(/\bv\d+(?:\.\d+)*\b/gi, ' '));
  const explicitMethod = String(query).toUpperCase().match(/\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b/)?.[1];
  const action = raw.find((term) => ACTIONS[term]);
  const methods = explicitMethod ? [explicitMethod] : (ACTIONS[action] || []);
  const terms = [...new Set(raw.filter((term) => term !== 'id' && !term.endsWith('id')
    && !STOP.has(term) && !ACTIONS[term] && !METHOD_NAMES.has(term.toUpperCase()) && !/^[0-9a-f]{16,}$/.test(term)))];
  const collection = /\b(all|list|collection)\b/i.test(query);
  const single = /\b(one|single|specific|by id)\b/i.test(query) || /\{[^}]+\}/.test(query);
  return { methods, version, terms, collection, single };
}

export function matchesApiSearchIntent(query, operation, options = {}) {
  const parsed = parsedQuery(query);
  const hints = searchOptions(options);
  const path = String(operation.path || '');
  const method = String(operation.method || '').toUpperCase();
  const pathHasId = /\{[^}]+\}\/?$/.test(path);
  if (hints.enforceIntent && parsed.methods.length && !parsed.methods.includes(method)) return false;
  if (hints.enforceIntent && hints.distinguishGetAll && method === 'GET') {
    if (parsed.collection && pathHasId) return false;
    if (parsed.single && !pathHasId) return false;
  }
  if (hints.enforceIntent && hints.strictEntity && parsed.methods.length && parsed.terms.length) {
    if (!entitiesAfterVersion(path).some((entity) => entityMatches(entity, parsed.terms, hints.entityGroups))) return false;
  }
  return true;
}

const preparedCache = new WeakMap();

/** The tokenised fields of one candidate. Built once and reused for every keystroke. */
function prepared(operation) {
  const sources = [operation.path, operation.summary, operation.description,
    operation.metadata, operation.service, operation.version];
  const hit = preparedCache.get(operation);
  if (hit && hit.sources.every((value, index) => value === sources[index])) return hit;
  const path = String(operation.path || '');
  const entry = {
    sources,
    path,
    resource: words(path.replace(/\{[^}]+\}/g, ' ')),
    summary: words(operation.summary),
    description: words(operation.description),
    metadata: words(operation.metadata),
    service: words(operation.service),
    explicitVersion: String(operation.version || '').trim().match(/^v?(\d+(?:\.\d+)*)$/i)?.[1],
    pathVersions: [...path.matchAll(/(?:^|\/)v(\d+(?:\.\d+)*)(?=\/|$)/gi)].map((match) => match[1]),
    pathHasId: /\{[^}]+\}\/?$/.test(path),
    entities: entitiesAfterVersion(path),
  };
  preparedCache.set(operation, entry);
  return entry;
}

/** Tokenise a candidate ahead of time so the first keystroke is not the slow one. */
export function prepareApiSearchCandidate(operation) {
  prepared(operation);
}

export function scoreApiSearch(query, operation, options = {}) {
  const parsed = parsedQuery(query);
  const method = String(operation.method || '').toUpperCase();
  const { resource, summary, description, metadata, service, explicitVersion, pathVersions, pathHasId, entities } = prepared(operation);
  if (!matchesApiSearchIntent(query, operation, options)) return 0;
  const equivalentEntity = entities.some((entity) =>
    [...entityGroupKeys(entity, parsed.terms, searchOptions(options).entityGroups)]
      .some((key) => key.startsWith('group:')));
  const fields = [resource, summary, service, metadata, description];
  let score = 0;
  let matched = 0;
  for (const term of parsed.terms) {
    let best = 0;
    for (let i = 0; i < fields.length; i++) {
      const field = fields[i];
      const weight = [8, 6, 4, 3, 2][i];
      if (field.includes(term)) best = Math.max(best, weight);
      else if (term.length >= 3 && field.some((word) => word.startsWith(term))) best = Math.max(best, weight * 0.6);
    }
    if (!best && equivalentEntity) best = 6;
    if (best) { matched++; score += best; }
  }
  if (parsed.terms.length && !matched) return 0;
  if (parsed.terms.length) score += 4 * matched / parsed.terms.length;
  if (parsed.methods.length) score += parsed.methods.includes(method) ? 5 : -5;
  if (parsed.version) score += explicitVersion === parsed.version || pathVersions.includes(parsed.version) ? 5 : -5;
  if (parsed.collection && method === 'GET') score += pathHasId ? -2 : 2;
  if (parsed.single && method === 'GET') score += pathHasId ? 2 : 0;
  if (!parsed.terms.length && !parsed.methods.length && !parsed.version) return 0;
  return Math.max(0, score);
}

export function rankApiSearch(query, candidates, options = {}) {
  return candidates.map((candidate, index) => ({ candidate, index, score: scoreApiSearch(query, candidate, options) }))
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || left.index - right.index);
}

export function combinedSearchScore(localScore, aiRank) {
  return localScore + (aiRank === undefined ? 0 : 5 / (aiRank + 1));
}

function escapedParameterPattern(name) {
  const spaced = String(name).replace(/([a-z0-9])([A-Z])/g, '$1 $2');
  return [...spaced].map((character) => /[a-z0-9]/i.test(character)
    ? character
    : character === ' ' ? '[\\s_-]*'
      : `\\${character}`).join('');
}

function parameterPatterns(parameterName) {
  const raw = String(parameterName);
  const compact = raw.replace(/[_\s-]+/g, '');
  const aliases = new Set([raw]);
  if (/id$/i.test(compact) && compact.length > 2) {
    const stem = compact.slice(0, -2);
    aliases.add(stem);
    aliases.add(`${stem}Id`);
    aliases.add(`${stem}_id`);
    aliases.add(`${stem}-id`);
  } else {
    aliases.add(`${raw}Id`);
    aliases.add(`${raw}_id`);
    aliases.add(`${raw}-id`);
  }
  return [...aliases].map(escapedParameterPattern).sort((left, right) => right.length - left.length);
}

export function requestValuesFromDocument(document, parameterNames) {
  const text = String(document || '').trim();
  const values = {};
  if (!text) return values;

  for (const parameterName of parameterNames) {
    const name = `(?:${parameterPatterns(parameterName).join('|')})`;
    const quoted = text.match(new RegExp(`(?:^|\\W)["']?${name}["']?\\s*(?:=|:|\\bis\\b)?\\s*["']([^"']+)["']`, 'i'));
    const unquoted = text.match(new RegExp(`(?:^|\\W)["']?${name}["']?\\s*(?:(?:=|:)\\s*|\\bis\\b\\s+|\\s+)([^\\s,;&]+)`, 'i'));
    let value = quoted?.[1] || unquoted?.[1] || '';
    value = value.replace(/[)\]}]+$/, '');
    if (!value || /^(?:for|with|and|then|please)$/i.test(value)) continue;
    values[parameterName] = value;
  }
  return values;
}

export function updateRequestValuesFromDocument(current, previousDocument, nextDocument, parameterNames) {
  const previous = requestValuesFromDocument(previousDocument, parameterNames);
  const next = requestValuesFromDocument(nextDocument, parameterNames);
  const updated = { ...current };
  for (const name of parameterNames) {
    if (Object.hasOwn(previous, name)
      && current[name] === previous[name]
      && !Object.hasOwn(next, name)) delete updated[name];
  }
  return { ...updated, ...next };
}

/**
 * The highest score `scoreApiSearch` can give a query, so a raw score can be shown as a fraction (0 to 1) of what was possible.
 * Mirrors the weights in scoreApiSearch: 8 for a path match per term, 4 for covering every term, 5 for the method, 5 for the version, 2 for shape.
 */
export function searchPotential(query) {
  const parsed = parsedQuery(query);
  let potential = parsed.terms.length * 8;
  if (parsed.terms.length) potential += 4;
  if (parsed.methods.length) potential += 5;
  if (parsed.version) potential += 5;
  if (parsed.collection || parsed.single) potential += 2;
  return potential;
}
