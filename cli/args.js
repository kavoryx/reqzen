'use strict';
// A small argument parser for the command line (step S44). No dependencies. `--name value` and `--name=value` both work; a flag that
// is not known is a configuration error, so a typo never silently runs something else.
const VALUE_FLAGS = new Set(['env', 'catalog', 'flow', 'format', 'out', 'data', 'env-file', 'allow-env', 'rules', 'graphql-rules', 'baseline', 'current', 'fail-on', 'service', 'var', 'max-rows']);
const BOOLEAN_FLAGS = new Set(['allow-write', 'no-auth', 'help', 'version']);
const REPEATABLE = new Set(['var']);

class UsageError extends Error { constructor(message) { super(message); this.name = 'UsageError'; this.code = 'E_USAGE'; } }

function parse(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = String(argv[i]);
    if (arg === '--') { positional.push(...argv.slice(i + 1).map(String)); break; }
    if (!arg.startsWith('--')) { positional.push(arg); continue; }
    const eq = arg.indexOf('=');
    const name = (eq > 0 ? arg.slice(2, eq) : arg.slice(2));
    if (BOOLEAN_FLAGS.has(name)) {
      if (eq > 0) throw new UsageError(`--${name} does not take a value.`);
      flags[name] = true;
    } else if (VALUE_FLAGS.has(name)) {
      let value;
      if (eq > 0) value = arg.slice(eq + 1);
      else { i += 1; value = argv[i]; if (value === undefined || String(value).startsWith('--')) throw new UsageError(`--${name} needs a value.`); }
      if (REPEATABLE.has(name)) (flags[name] = flags[name] || []).push(String(value));
      else flags[name] = String(value);
    } else throw new UsageError(`Unknown option --${name}. Run reqzen --help.`);
  }
  return { command: positional[0] || '', positional: positional.slice(1), flags };
}

/** `--var name=value` pairs into an object. A name must look like a parameter name. */
function parseVars(list) {
  const out = {};
  for (const item of list || []) {
    const at = item.indexOf('=');
    if (at < 1 || !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(item.slice(0, at))) throw new UsageError(`--var needs name=value, got "${item.slice(0, 40)}".`);
    out[item.slice(0, at)] = item.slice(at + 1);
  }
  return out;
}

module.exports = { parse, parseVars, UsageError, VALUE_FLAGS, BOOLEAN_FLAGS };
