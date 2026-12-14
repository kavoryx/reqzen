#!/usr/bin/env node
// AI evaluation harness runner (step S33b, doc 13 G4). It never sends a request to a real API: cases run against fixture catalogs only.
//
//   node eval/run.js [--provider stub|local] [--model name] [--base-url url] [--out dir]
//                    [--baseline file] [--check] [--update-baseline] [--cases dir] [--catalogs dir]
//
//   --check            exit 1 if any gated metric fell below the baseline by more than its allowed drop
//   --update-baseline  record this run as the baseline (stub runs only unless --provider is given explicitly)
//
// The stub provider is deterministic and needs no model, so it is what CI runs. `--provider local` asks a local model instead.

const fs = require('node:fs');
const path = require('node:path');
const { scoreCase, aggregate, gatedValues, compare } = require('./metrics');
const { toJson, toMarkdown } = require('./report');
const { createProvider } = require('./providers');

const HERE = __dirname;
const DEFAULT_MAX_DROP = 0.02;

function readJson(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

function loadCases(dir = path.join(HERE, 'cases')) {
  const cases = [];
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const list = readJson(path.join(dir, name));
    if (!Array.isArray(list)) throw new Error(`${name} must hold a list of cases.`);
    for (const c of list) cases.push(c);
  }
  return cases;
}

function loadCatalogs(dir = path.join(HERE, 'catalogs')) {
  const out = {};
  for (const name of fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) out[name.slice(0, -5)] = readJson(path.join(dir, name));
  return out;
}

/** Checks the cases against the catalogs, so a typo in an operation id fails here and not as a silent miss. */
function validateCases(cases, catalogs) {
  const problems = [];
  const seen = new Set();
  for (const c of cases) {
    if (!c.id || seen.has(c.id)) problems.push(`case id "${c.id}" is missing or repeated`);
    seen.add(c.id);
    const catalog = catalogs[c.catalog];
    if (!catalog) { problems.push(`${c.id}: unknown catalog "${c.catalog}"`); continue; }
    const known = new Set(catalog.operations.map((o) => o.operationId));
    for (const id of [...(c.expectTop3 || []), ...(c.expectSteps || []), ...(c.forbidden || [])]) if (!known.has(id)) problems.push(`${c.id}: "${id}" is not in the ${c.catalog} catalog`);
    if (typeof c.question !== 'string' || c.question.trim() === '') problems.push(`${c.id}: the question is empty`);
    const secretLike = /(?:bearer\s+[a-z0-9._-]{8,}|sk-[a-z0-9]{16,}|password\s*[=:]\s*\S+)/i;
    if (secretLike.test(JSON.stringify(c))) problems.push(`${c.id}: looks like it holds a secret`);
  }
  return problems;
}

async function runEval({ provider = createProvider('stub'), cases = loadCases(), catalogs = loadCatalogs(), clock = () => Date.now(), baseline = null, prices = null } = {}) {
  const problems = validateCases(cases, catalogs);
  if (problems.length) throw new Error(`The evaluation cases are not valid:\n- ${problems.join('\n- ')}`);
  const scores = [];
  for (const c of cases) {
    const started = clock();
    const result = await provider.analyse({ question: c.question, catalog: catalogs[c.catalog] });
    scores.push(scoreCase(c, result, Math.max(0, Math.round(clock() - started))));
  }
  const metrics = aggregate(scores, { prices, local: provider.local === true });
  const comparison = compare(metrics, baseline);
  return { provider: provider.name, model: provider.model || '', metrics, comparison };
}

function parseArgs(argv) {
  const args = { provider: 'stub', model: '', baseUrl: '', out: path.join(HERE, 'out'), baseline: path.join(HERE, 'baseline.json'), check: false, updateBaseline: false, cases: undefined, catalogs: undefined, explicitProvider: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const next = () => { i += 1; if (i >= argv.length) throw new Error(`${a} needs a value.`); return argv[i]; };
    if (a === '--provider') { args.provider = next(); args.explicitProvider = true; }
    else if (a === '--model') args.model = next();
    else if (a === '--base-url') args.baseUrl = next();
    else if (a === '--out') args.out = next();
    else if (a === '--baseline') args.baseline = next();
    else if (a === '--cases') args.cases = next();
    else if (a === '--catalogs') args.catalogs = next();
    else if (a === '--check') args.check = true;
    else if (a === '--update-baseline') args.updateBaseline = true;
    else throw new Error(`Unknown option ${a}.`);
  }
  return args;
}

async function main(argv) {
  const args = parseArgs(argv);
  const provider = createProvider(args.provider, { model: args.model, baseUrl: args.baseUrl });
  let baseline = null;
  try { baseline = readJson(args.baseline); } catch { /* none yet */ }
  if (baseline && baseline.provider && baseline.provider !== provider.name && !args.updateBaseline) {
    console.log(`Note: the baseline was recorded with the ${baseline.provider} provider, this run uses ${provider.name}. Differences may be the provider, not a regression.`);
  }
  const run = await runEval({ provider, cases: loadCases(args.cases), catalogs: loadCatalogs(args.catalogs), clock: () => Number(process.hrtime.bigint() / 1000000n), baseline });
  fs.mkdirSync(args.out, { recursive: true });
  fs.writeFileSync(path.join(args.out, 'report.json'), toJson(run));
  fs.writeFileSync(path.join(args.out, 'report.md'), toMarkdown(run));
  const m = run.metrics;
  console.log(`AI evaluation (${run.provider}): ${m.cases} cases, ${m.passed} fully correct. top-1 ${run.comparison.rows[0].current}, top-3 ${run.comparison.rows[1].current}, plan order ${run.comparison.rows[2].current}, binding F1 ${run.comparison.rows[3].current}, refusal ${run.comparison.rows[4].current}.`);
  console.log(`Report written to ${path.relative(process.cwd(), args.out) || '.'}/report.md and report.json.`);
  if (args.updateBaseline) {
    const record = { provider: run.provider, model: run.model, maxDrop: baseline && Number.isFinite(baseline.maxDrop) ? baseline.maxDrop : DEFAULT_MAX_DROP, cases: m.cases, values: gatedValues(m) };
    fs.writeFileSync(args.baseline, `${JSON.stringify(record, null, 2)}\n`);
    console.log(`Baseline recorded in ${path.relative(process.cwd(), args.baseline)}.`);
    return 0;
  }
  if (!run.comparison.hasBaseline) console.log('No baseline yet. Run with --update-baseline to record one.');
  if (args.check) {
    if (!run.comparison.hasBaseline) { console.error('--check needs a baseline.'); return 1; }
    if (run.comparison.regressions.length) { console.error(`Regression in: ${run.comparison.regressions.join(', ')} (allowed drop ${run.comparison.maxDrop}).`); return 1; }
    console.log('No regression against the baseline.');
  }
  return 0;
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => { console.error(error.message); process.exitCode = 2; });
}

module.exports = { runEval, loadCases, loadCatalogs, validateCases, parseArgs, main };
