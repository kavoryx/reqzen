'use strict';
// reqzen run <flow.json|collection.json> --catalog snapshot.json --env <name> [--flow name] [--var k=v] [--data rows.csv]
//           [--env-file envs.json] [--allow-write] [--allow-env a,b] [--no-auth]
// The token comes only from the REQZEN_TOKEN (or REQZEN_TOKEN_<ENV>) environment variable. Exit codes: 0 ok, 1 a step failed, 3 configuration, 4 blocked.
const fs = require('node:fs');
const path = require('node:path');
const { parseVars } = require('../args');
const { parseCsv } = require('../csv');
const policy = require('../policy');
const runner = require('../runner');
const { ConfigError, EXIT } = require('../errors');

const readJson = (file, cwd, what) => {
  let text;
  try { text = fs.readFileSync(path.resolve(cwd, file), 'utf8'); } catch { throw new ConfigError(`The ${what} file ${file} could not be read.`); }
  if (Buffer.byteLength(text, 'utf8') > 5 * 1024 * 1024) throw new ConfigError(`The ${what} file ${file} is larger than 5 MB.`);
  try { return { value: JSON.parse(text), text }; } catch { throw new ConfigError(`The ${what} file ${file} is not valid JSON.`); }
};

/** A flow object from a flow file, a file holding {flows:[...]} (the app's chat-flows.json) or a simple collection. */
function pickFlow(doc, wanted) {
  if (doc && Array.isArray(doc.flows)) {
    const flows = doc.flows;
    const found = wanted ? flows.find((f) => f && (f.name === wanted || f.id === wanted)) : flows.length === 1 ? flows[0] : null;
    if (!found) throw new ConfigError(wanted ? `There is no flow called "${wanted}" in that file.` : `That file holds ${flows.length} flows. Choose one with --flow <name>: ${flows.map((f) => f && f.name).join(', ')}.`);
    return found;
  }
  if (doc && Array.isArray(doc.requests)) {
    // A collection: a list of requests that run in order, each with its own literal inputs and no parameters.
    return {
      name: String(doc.collection || doc.name || 'collection'), parameters: [],
      steps: doc.requests.slice(0, 12).map((r, i) => ({ id: `s${i + 1}`, operationId: String(r.operationId || ''), purpose: String(r.purpose || '').slice(0, 300), inputs: Object.fromEntries(Object.entries(r.inputs || {}).map(([k, v]) => [k, { kind: 'literal', value: v }])) })),
    };
  }
  if (doc && Array.isArray(doc.steps)) return { parameters: [], ...doc, name: String(doc.name || 'flow') };
  throw new ConfigError('The file is not a flow (it needs "steps"), a file of flows ("flows") or a collection ("requests").');
}

async function runCommand({ positional, flags, cwd, env, transport, now }) {
  const flowFile = positional[0];
  if (!flowFile) throw new ConfigError('Give a flow or collection file: reqzen run <file> --catalog <snapshot.json> --env <name>.');
  if (!flags.catalog) throw new ConfigError('Give the catalog snapshot with --catalog <snapshot.json> (create one with reqzen scan --out).');
  const flow = pickFlow(readJson(flowFile, cwd, 'flow').value, flags.flow);
  const catalog = runner.loadCatalog(readJson(flags.catalog, cwd, 'catalog').text);
  const extra = flags['env-file'] ? readJson(flags['env-file'], cwd, 'environments').value : [];
  if (!Array.isArray(extra)) throw new ConfigError('The environments file must be a list of { "name", "baseUrl" } objects.');
  const environment = runner.resolveEnvironment(catalog.snapshot, extra, flags.env);
  const token = flags['no-auth'] ? '' : runner.tokenFor(env, environment);
  const allowEnv = policy.parseAllowList(flags['allow-env']);
  const base = parseVars(flags.var);

  let rows = [{}];
  if (flags.data) {
    let text;
    try { text = fs.readFileSync(path.resolve(cwd, flags.data), 'utf8'); } catch { throw new ConfigError(`The data file ${flags.data} could not be read.`); }
    try { rows = parseCsv(text, { maxRows: Number.isInteger(Number(flags['max-rows'])) && Number(flags['max-rows']) > 0 ? Math.min(500, Number(flags['max-rows'])) : 500 }); } catch (error) { throw new ConfigError(error instanceof Error ? error.message : 'The data file is not valid.'); }
    if (rows.length === 0) throw new ConfigError('The data file has a header but no rows.');
  }

  const started = Date.now();
  const iterations = [];
  for (let i = 0; i < rows.length; i += 1) {
    const values = { ...base, ...rows[i] };
    const result = await runner.runFlow({ flow, values, catalog, environment, token, allowWrite: flags['allow-write'] === true, allowEnv, transport, now });
    iterations.push({ index: i + 1, values: flags.data ? rows[i] : {}, ...result });
    if (result.status === 'blocked') break; // a policy block is the same for every row: stop instead of repeating it
  }
  const steps = iterations.flatMap((it) => it.steps);
  const count = (o) => steps.filter((s) => s.outcome === o).length;
  const report = {
    command: 'run', flow: { name: flow.name }, environment: { name: environment.name, production: environment.production === true },
    iterations: iterations.map(({ index, values, status, steps: st, message }) => ({ index, values, status, steps: st, ...(message ? { message } : {}) })),
    summary: { passed: count('passed'), failed: count('failed'), blocked: iterations.filter((it) => it.status === 'blocked').length, skipped: count('skipped'), total: steps.length, durationMs: Date.now() - started },
  };
  const exit = iterations.some((it) => it.status === 'blocked') ? EXIT.POLICY : iterations.some((it) => it.status === 'failed') ? EXIT.FAILED : EXIT.OK;
  return { report, exit, secrets: token ? [token] : [] };
}

module.exports = { run: runCommand, pickFlow };
