// One value for one API, used everywhere an API has to be recognised again: Recent APIs, Favorites, collections and
// History. It is worked out from what the API is, not from where it was found:
//   REST:     service, GET/POST/..., the path with parameter names removed, the contract version
//   GraphQL:  service, query | mutation | subscription, the field name, the contract version
// so the same API keeps the same id after a rescan, in another snapshot, on another computer, and in exported files,
// and two GraphQL fields on one address (POST /graphql) get two ids.
// The hash is written out here, and again in ui/src/lib/apiId.ts, so the page and the main process agree; a shared test
// list (test/apiId.test.js and ui/src/lib/apiId.test.ts) fails if the two ever differ.
const { normalizePath } = require('./operationIdentity');

/** cyrb53: a 53-bit hash of a string. */
function hash53(text, seed = 0) {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

const text = (value) => String(value == null ? '' : value).trim();

/**
 * The api id of a catalog operation, a saved library item, or the `operation` block of a History entry; they name their
 * fields a little differently (httpMethod / method, pathTemplate / path, graphql.field / graphqlField).
 */
function apiIdOf(api) {
  const a = api || {};
  const service = text(a.serviceName) || text(a.serviceId);
  const version = text(a.contractVersion);
  const graphqlField = text(a.graphqlField || (a.graphql && a.graphql.field));
  const canonical = a.protocol === 'graphql' && graphqlField
    ? ['graphql', service, text(a.operationType || 'query').toLowerCase(), graphqlField, version]
    : ['rest', service, text(a.httpMethod || a.method).toUpperCase(), normalizePath(a.pathTemplate || a.path), version];
  return `api_${hash53(canonical.join('\u001f')).toString(36).padStart(11, '0')}`;
}

module.exports = { apiIdOf, hash53 };
