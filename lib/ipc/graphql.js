// GraphQL schema fetch and drift check (step S31). Runs only when the user clicks "Fetch schema".
// The request goes through the same pipeline as every other request (policy, token rules, confirmations, classification)
// by calling ctx.executeRun, and is not added to history.

module.exports = function register(ctx) {
  const { ipcMain } = require('electron');
  const introspection = require('../graphql/introspection');
  const drift = require('../graphql/drift');
  const schemaStore = require('../graphql/schemaStore');

  ipcMain.handle('graphql:introspect', async (_event, input) => {
    const run = input && input.run;
    if (!run || typeof run !== 'object' || !run.operation || run.operation.protocol !== 'graphql') {
      return { ok: false, problems: ['Fetching a schema needs a GraphQL operation.'] };
    }
    // The page cannot choose what is sent: the body is always the standard introspection query, as a read.
    const body = { mode: 'graphql', mediaType: 'application/json', format: 'json', value: '', fields: [], multipartFields: [], file: null, query: introspection.INTROSPECTION_QUERY, variables: '{}', operationName: 'IntrospectionQuery' };
    const operation = { ...run.operation, operationType: 'query', summary: 'Schema introspection' };
    const result = await ctx.executeRun({ ...run, method: 'POST', body, operation, draft: undefined, paginate: undefined }, { noHistory: true });
    if (!result || result.ok === false) {
      return { ok: false, cancelled: result && result.cancelled === true, problems: (result && result.problems) || ['The request could not be sent.'] };
    }
    const why = introspection.explainFailure(result.status, result.body);
    if (why) return { ok: false, status: result.status, problems: [why] };

    let live;
    try {
      live = introspection.fromIntrospection(typeof result.body === 'string' ? JSON.parse(result.body) : result.body);
    } catch (error) {
      return { ok: false, status: result.status, problems: [error instanceof Error ? error.message : 'The schema could not be read.'] };
    }
    const key = String(input.serviceKey || '').slice(0, 600);
    const fetchedAt = new Date().toISOString();
    let previous = null;
    let previousFetchedAt = '';
    if (ctx.graphqlSchemasFile && key) {
      const stored = schemaStore.get(ctx.graphqlSchemasFile, key);
      if (stored) { previous = stored.schema; previousFetchedAt = stored.fetchedAt; }
    }
    const report = drift.driftAgainstLive({
      scanned: input.scanned && typeof input.scanned === 'object' ? input.scanned : null,
      operations: Array.isArray(input.operations) ? input.operations : [],
      live,
      previous,
    });
    if (ctx.graphqlSchemasFile && key) {
      try { schemaStore.put(ctx.graphqlSchemasFile, key, live, fetchedAt); } catch (error) { console.error('Could not store the fetched schema:', error); }
    }
    const typeCount = Object.keys(live.types).length;
    const rootCount = (name) => (name && live.types[name] && live.types[name].fields ? live.types[name].fields.length : 0);
    return {
      ok: true,
      fetchedAt,
      previousFetchedAt,
      truncated: live.truncated === true,
      counts: { types: typeCount, queries: rootCount(live.rootTypes.query), mutations: rootCount(live.rootTypes.mutation), subscriptions: rootCount(live.rootTypes.subscription) },
      drift: report,
    };
  });
};
