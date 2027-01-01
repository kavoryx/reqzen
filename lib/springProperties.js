// Reads the plain settings of a Spring Boot project (application.properties / application.yml / application.yaml under
// src/main/resources) so a path such as "/api/${version}/items" can be written with the value the project gives it.
// Only literal values are used; a value that itself holds a placeholder, or a key that is missing, is left as it is.
const fs = require('fs');
const path = require('path');

const FILES = ['application.properties', 'application.yml', 'application.yaml', 'bootstrap.properties', 'bootstrap.yml', 'bootstrap.yaml'];
const MAX_BYTES = 256 * 1024;

function clean(value) {
  let s = String(value ?? '').replace(/\s+#.*$/, '').trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) s = s.slice(1, -1);
  return s;
}

function fromProperties(text, into) {
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith('!')) continue;
    const m = /^([^=:\s]+)\s*[=:]\s*(.*)$/.exec(line);
    if (m && !into.has(m[1])) into.set(m[1], clean(m[2]));
  }
}

function fromYaml(text, into) {
  const stack = [];
  for (const raw of String(text).split(/\r?\n/)) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('---')) continue;
    const indent = raw.length - raw.trimStart().length;
    const m = /^("[^"]+"|'[^']+'|[A-Za-z0-9_.-]+)\s*:(?:\s+(.*))?$/.exec(trimmed);
    if (!m) continue;
    const key = m[1].replace(/^["']|["']$/g, '');
    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) stack.pop();
    const rest = (m[2] || '').trim();
    if (rest === '' || rest.startsWith('#')) {
      stack.push({ indent, key });
    } else {
      const full = [...stack.map((s) => s.key), key].join('.');
      if (!into.has(full)) into.set(full, clean(rest));
    }
  }
}

/** A Map of setting name to value for the project in `dir`; empty when it has no application file. */
function readSpringProperties(dir) {
  const into = new Map();
  const resources = path.join(dir, 'src', 'main', 'resources');
  for (const name of FILES) {
    const file = path.join(resources, name);
    try {
      if (!fs.statSync(file).isFile() || fs.statSync(file).size > MAX_BYTES) continue;
      const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
      if (name.endsWith('.properties')) fromProperties(text, into);
      else fromYaml(text, into);
    } catch { /* a missing file is normal */ }
  }
  return into;
}

/**
 * Replaces ${name} and ${name:default} in a path. Known names take the project's value, otherwise the default is used.
 * A name with neither stays as {name}, which the request builder asks for as a path value.
 * Returns { path, unresolved: [names] }.
 */
function resolvePlaceholders(text, properties) {
  const unresolved = [];
  const resolved = String(text).replace(/\$\{([^}:]+?)(?::([^}]*))?\}/g, (_all, name, fallback) => {
    const key = name.trim();
    const value = properties && properties.has(key) ? properties.get(key) : undefined;
    if (value !== undefined && value !== '' && !value.includes('${')) return value;
    if (fallback !== undefined) return fallback;
    if (!unresolved.includes(key)) unresolved.push(key);
    return `{${key}}`;
  });
  return { path: resolved, unresolved };
}

module.exports = { readSpringProperties, resolvePlaceholders };
