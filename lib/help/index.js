// Offline help content (step S73): the guides in docs/help and the error catalogue. The page adds the settings registry and builds the search
// index; nothing here uses the network.
const fs = require('fs');
const path = require('path');
const errorCatalog = require('../errors/catalog');

const GUIDE_DIR = path.join(__dirname, '..', '..', 'docs', 'help');

/** Every guide as { id, title, body }: the first line "# Title" is the title. */
function loadGuides(dir = GUIDE_DIR) {
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.md')).sort(); } catch { return []; }
  return names.map((name) => {
    const text = fs.readFileSync(path.join(dir, name), 'utf8');
    const lines = text.split('\n');
    const title = (lines[0] || '').replace(/^#\s*/, '').trim() || name.replace(/\.md$/, '');
    return { id: name.replace(/\.md$/, ''), title, body: lines.slice(1).join('\n').trim() };
  });
}

/** The error catalogue as a list: { code, title, cause, remediation, helpId }. */
function errorList(catalog = errorCatalog) {
  return Object.entries(catalog).map(([code, e]) => ({ code, title: e.title, cause: e.cause, remediation: e.remediation, helpId: e.helpId }));
}

function content(dir) { return { guides: loadGuides(dir), errors: errorList() }; }

module.exports = { loadGuides, errorList, content, GUIDE_DIR };
