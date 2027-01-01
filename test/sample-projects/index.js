// Helpers shared by the unit tests (test/sampleProjects.test.js) and the Playwright specs (e2e/sample-projects.spec.ts).
// Each sample project is a folder here with its source code and a contract.json that says what the tool must find in it
// and what a request to each operation looks like. Fake data only.
const fs = require('fs');
const os = require('os');
const path = require('path');
const mockServer = require('./mock-server');

const root = __dirname;
const knownIssues = JSON.parse(fs.readFileSync(path.join(root, 'known-issues.json'), 'utf8'));

/** Every project's contract, with its folder. Sorted so a run is the same on every machine. */
function projects() {
  return fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(root, entry.name, 'contract.json')))
    .map((entry) => ({ ...JSON.parse(fs.readFileSync(path.join(root, entry.name, 'contract.json'), 'utf8')), folder: path.join(root, entry.name) }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

const supported = () => projects().filter((p) => p.supported !== false);

/** "/items/{itemId}" with { itemId: 'a b' } -> "/items/a%20b" */
const fillPath = (template, params = {}) => template.replace(/\{([^}/]+)\}/g, (_m, name) => encodeURIComponent(params[name] ?? name));

/** The address a REST operation of a contract is called on. */
function restUrl(base, op) {
  const query = new URLSearchParams(op.query || {}).toString();
  return `${base}${fillPath(op.path, op.pathParams)}${query ? `?${query}` : ''}`;
}

/** A JavaScript value as a GraphQL literal: { a: 'x', b: [1] } -> {a: "x", b: [1]} */
function literal(value) {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return `[${value.map(literal).join(', ')}]`;
  if (typeof value === 'object') return `{${Object.entries(value).map(([k, v]) => `${k}: ${literal(v)}`).join(', ')}}`;
  return JSON.stringify(value);
}

/** The query text for a GraphQL operation of a contract, for example: query { book(id: "b-1") { marker } } */
function graphqlQuery(op) {
  const args = Object.entries(op.variables || {}).map(([k, v]) => `${k}: ${literal(v)}`).join(', ');
  return `${op.type} { ${op.field}${args ? `(${args})` : ''} ${op.selection || '{ marker }'} }`;
}

/** "GET /a/{id}" or "query.book", the same key the tool shows for an operation of the project. */
const operationKey = (op) => (op.field ? `${op.type}.${op.field}` : `${op.method} ${op.path}`);

/** The key of an operation of a scanned snapshot. */
const scannedKey = (o) => (o.graphql ? o.graphql.operationKey : `${o.httpMethod} ${o.pathTemplate}`);

/** Copies every supported project into one new parent folder, so the whole parent can be scanned at once. */
function makeParent({ include = projects() } = {}) {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-sample-parent-'));
  for (const project of include) fs.cpSync(project.folder, path.join(parent, project.id), { recursive: true });
  return parent;
}

module.exports = { root, knownIssues, projects, supported, fillPath, restUrl, literal, graphqlQuery, operationKey, scannedKey, makeParent, mockServer };
