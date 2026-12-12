#!/usr/bin/env node
// Runs the benchmark cases and prints one JSON report (step S69).
//   node --import tsx bench/run.js                 run all and print the report
//   node --import tsx bench/run.js --check         compare with bench/baseline.json and exit 1 on a regression
//   node --import tsx bench/run.js --write         write the report as the new baseline
//   node --import tsx bench/run.js --only search-per-keystroke
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cases, median, p95, round, OPERATIONS } = require('./cases');

const BASELINE = path.join(__dirname, 'baseline.json');
// A run may be this many times slower than the stored baseline before --check fails. CI machines are noisy and differ from the
// machine that recorded the baseline, so the factor is generous; a deliberate 10x slowdown still fails.
const FACTOR = Number(process.env.BENCH_FACTOR || 3);

async function main() {
  const args = process.argv.slice(2);
  const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
  const results = {};
  for (const [name, run] of Object.entries(cases)) {
    if (only && name !== only) continue;
    const started = Date.now();
    const out = await run();
    results[name] = {
      unit: out.unit, median: round(median(out.samples)), p95: round(p95(out.samples)), max: round(Math.max(...out.samples)), n: out.samples.length,
      budget: out.budget, ...(out.detail ? { detail: out.detail } : {}), wallMs: Date.now() - started,
    };
  }
  const report = {
    schema: 1, operations: OPERATIONS, node: process.version, platform: `${process.platform}-${process.arch}`, cpus: os.cpus().length,
    heapUsedMb: Math.round(process.memoryUsage().heapUsed / 1048576), results,
  };
  if (args.includes('--write')) { fs.writeFileSync(BASELINE, `${JSON.stringify(report, null, 2)}\n`); console.error(`Baseline written to ${BASELINE}`); }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (args.includes('--check')) process.exitCode = check(report);
}

/** 0 when every case is within FACTOR of the baseline; 1 otherwise. Budgets are reported, never failed here (see docs/BASELINE.md). */
function check(report) {
  if (!fs.existsSync(BASELINE)) { console.error('No bench/baseline.json: run with --write first.'); return 1; }
  const baseline = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
  let failed = 0;
  for (const [name, now] of Object.entries(report.results)) {
    const was = baseline.results && baseline.results[name];
    if (!was) { console.error(`NEW   ${name}: no baseline yet`); continue; }
    const limit = Math.max(was.median * FACTOR, was.median + 5);
    const over = now.median > limit;
    if (over) failed += 1;
    const budget = typeof now.budget === 'number' && now.p95 > now.budget ? `  (over its ${now.budget} ${now.unit} budget at p95)` : '';
    console.error(`${over ? 'FAIL' : 'ok  '}  ${name}: median ${now.median} ${now.unit}, baseline ${was.median}, limit ${round(limit)}${budget}`);
  }
  return failed ? 1 : 0;
}

main().catch((error) => { console.error(error); process.exit(1); });
