// A small server for one sample project. It answers the routes (or GraphQL fields) listed in the project's
// contract.json, and keeps what it received, so a test can check that the tool sent the right method, path, query,
// headers and body. Fake data only. Works the same on macOS, Windows and Linux (plain Node, no dependencies).
//
//   const mock = await start(contract);      // contract = the parsed contract.json of a project
//   mock.url, mock.requests, mock.close()
const http = require('http');

const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** "/items/{itemId}" -> a matcher that returns { itemId: 'x' } or null. */
function pathMatcher(template) {
  const names = [];
  const source = template.split(/(\{[^}/]+\})/).map((part) => {
    const m = /^\{([^}/]+)\}$/.exec(part);
    if (!m) return escapeRegex(part);
    names.push(m[1]);
    return '([^/]+)';
  }).join('');
  const regex = new RegExp(`^${source}/?$`);
  return (pathname) => {
    const found = regex.exec(pathname);
    if (!found) return null;
    return Object.fromEntries(names.map((name, i) => [name, decodeURIComponent(found[i + 1])]));
  };
}

const rootField = (query) => {
  const match = /(?:query|mutation|subscription)?\s*(?:\w+\s*)?(?:\([^)]*\))?\s*\{\s*(\w+)/.exec(String(query || ''));
  return match ? match[1] : '';
};

async function start(contract) {
  const requests = [];
  const rest = (contract.operations || []).filter((op) => op.method && op.path).map((op) => ({ op, match: pathMatcher(op.path) }));
  const graphqlPath = contract.graphqlPath || '/graphql';
  const graphqlFields = new Map((contract.operations || []).filter((op) => op.field).map((op) => [op.field, op]));

  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      const record = { method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body: raw };
      requests.push(record);
      const send = (status, value, extra = {}) => {
        res.writeHead(status, { 'content-type': 'application/json', ...extra });
        res.end(status === 204 ? undefined : JSON.stringify(value));
      };
      // GraphQL: one address, the field name is in the body. Each field answers with its own marker.
      if (contract.kind === 'graphql') {
        if (url.pathname !== graphqlPath && url.pathname !== `${graphqlPath}/`) return send(404, { error: 'unknown route' });
        if (req.method !== 'POST') return send(405, { error: 'POST only' });
        let body = {};
        try { body = JSON.parse(raw || '{}'); } catch { return send(400, { errors: [{ message: 'body is not JSON' }] }); }
        const field = rootField(body.query);
        record.graphql = { field, variables: body.variables || {}, query: body.query || '', operationName: body.operationName || null };
        const known = graphqlFields.get(field);
        if (!known) return send(200, { errors: [{ message: `unknown field ${field}` }] });
        return send(200, { data: { [field]: { marker: `answer-from-${field}`, project: contract.id } } });
      }
      // REST: the route table of the contract.
      for (const { op, match } of rest) {
        const params = op.method === req.method ? match(url.pathname) : null;
        if (!params) continue;
        record.route = `${op.method} ${op.path}`;
        record.params = params;
        const status = (op.expect && op.expect.status) || 200;
        return send(status, { project: contract.id, operation: `${op.method} ${op.path}`, marker: `answer-from-${op.method}-${op.path}`, received: { params, query: record.query, body: raw ? safeJson(raw) : null } });
      }
      return send(404, { error: 'unknown route', method: req.method, path: url.pathname });
    });
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    requests,
    close: () => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); }),
  };
}

function safeJson(text) {
  try { return JSON.parse(text); } catch { return text; }
}

module.exports = { start, pathMatcher, rootField };
