// Reads a project folder into [{ path, text }] for the GraphQL scanner (tests only).
const fs = require('node:fs');
const path = require('node:path');

function readProject(root) {
  const out = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      out.push({ path: path.relative(root, full).split(path.sep).join('/'), text: fs.readFileSync(full, 'utf8') });
    }
  };
  walk(root);
  return out;
}

module.exports = { readProject };
