#!/usr/bin/env node
'use strict';
// Reqzen CI action entry (step S45). Runs the CLI in this checkout, writes JSON and JUnit reports, a job summary and one pull request
// comment, and sets outputs. See lib.js for the rules and docs/CI.md for the workflow. Nothing is read from inputs that could hold a secret.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const lib = require('./lib');

const CLI = path.join(__dirname, '..', '..', 'cli', 'index.js');
const MAX_CAPTURE = 5 * 1024 * 1024;
const TIMEOUT_MS = 15 * 60 * 1000;

/** Runs the CLI without a shell: arguments are an array, so no input can add to the command. */
function runCli(args, { env, cwd }) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = '';
    const cap = (current, chunk) => (current.length < MAX_CAPTURE ? current + chunk : current);
    child.stdout.on('data', (d) => { stdout = cap(stdout, d); });
    child.stderr.on('data', (d) => { stderr = cap(stderr, d); });
    const timer = setTimeout(() => child.kill('SIGKILL'), TIMEOUT_MS);
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code === null ? 3 : code, stdout, stderr }); });
    child.on('error', () => { clearTimeout(timer); resolve({ code: 3, stdout, stderr: 'The CLI could not be started.' }); });
  });
}

const readJson = (fsm, file) => { try { return JSON.parse(fsm.readFileSync(file, 'utf8')); } catch { return null; } };

async function runAction(io = {}) {
  const env = io.env || process.env;
  const fsm = io.fs || fs;
  const cli = io.runCli || runCli;
  const fetchFn = io.fetch || globalThis.fetch;
  const out = io.stdout || process.stdout;
  const workspace = path.resolve(env.GITHUB_WORKSPACE || io.cwd || process.cwd());
  const secrets = lib.secretsFrom(env);
  const redactor = lib.createRedactor(secrets);
  const log = (line) => out.write(`${redactor.text(line)}\n`);
  // Mask every secret in the runner's own log before anything else can print it. These are commands, not text, so they bypass redaction.
  for (const s of secrets) if (!/[\r\n]/.test(s)) out.write(`::add-mask::${s}\n`);

  const codes = [];
  let run = null; let drift = null; let scan = null; let inputs = null; let reportDir = path.join(workspace, 'reqzen-report');
  const files = {};
  try {
    inputs = lib.readInputs(env);
    reportDir = lib.inside(workspace, inputs.reportDir, 'report-dir');
    fsm.mkdirSync(reportDir, { recursive: true });
    const childEnv = { ...env };
    for (const key of Object.keys(childEnv)) if (key === 'GITHUB_TOKEN' || key.startsWith('INPUT_')) delete childEnv[key];
    const exec = async (args) => { const r = await cli(args, { env: childEnv, cwd: workspace }); for (const line of `${r.stderr}`.split('\n').filter(Boolean)) log(`reqzen: ${line}`); return r; };

    let catalog = lib.inside(workspace, inputs.catalog, 'catalog');
    let current = catalog;
    if (inputs.scanPath) {
      const target = path.join(reportDir, 'current.json');
      const r = await exec(['scan', lib.inside(workspace, inputs.scanPath, 'scan-path'), '--out', target, '--format', 'json', ...(inputs.rules ? ['--rules', inputs.rules] : []), ...(inputs.service ? ['--service', inputs.service] : [])]);
      try { scan = JSON.parse(r.stdout); } catch { scan = null; }
      if (r.code !== 0) codes.push(r.code);
      current = target; files.current = target;
      if (!catalog) catalog = target;
    }
    if (inputs.flow) {
      const target = path.join(reportDir, 'run.json');
      const args = ['run', lib.inside(workspace, inputs.flow, 'flow'), '--catalog', catalog, '--env', inputs.environment, '--format', 'json', '--out', target];
      if (inputs.flowName) args.push('--flow', inputs.flowName);
      if (inputs.envFile) args.push('--env-file', lib.inside(workspace, inputs.envFile, 'env-file'));
      if (inputs.data) args.push('--data', lib.inside(workspace, inputs.data, 'data'));
      if (inputs.allowWrite) args.push('--allow-write');
      if (inputs.allowEnv) args.push('--allow-env', inputs.allowEnv);
      const r = await exec(args);
      codes.push(r.code);
      run = readJson(fsm, target); files.run = target;
      if (!run && r.code !== 0) log(`The flow did not produce a report (exit ${r.code}).`);
    }
    if (inputs.baseline) {
      const target = path.join(reportDir, 'drift.json');
      const r = await exec(['drift', lib.inside(workspace, inputs.baseline, 'baseline'), current, '--fail-on', inputs.failOn, '--format', 'json', '--out', target]);
      codes.push(r.code);
      drift = readJson(fsm, target); files.drift = target;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The action could not run.';
    log(`::error::${message}`);
    codes.push(error && error.exitCode ? error.exitCode : 3);
  }

  const exit = lib.exitFor(codes.length ? codes : [0]);
  // JUnit files are made from the JSON reports, so the flows are only run once.
  const junit = {};
  try {
    if (run) { junit.run = path.join(reportDir, 'run.junit.xml'); fsm.writeFileSync(junit.run, lib.output.render('junit', run, redactor)); }
    if (drift) { junit.drift = path.join(reportDir, 'drift.junit.xml'); fsm.writeFileSync(junit.drift, lib.output.render('junit', drift, redactor)); }
  } catch { log('::warning::The JUnit report could not be written.'); }

  const summary = redactor.text(lib.buildSummary({ run, drift, exit, scan }));
  try { if (env.GITHUB_STEP_SUMMARY) fsm.appendFileSync(env.GITHUB_STEP_SUMMARY, `${summary}\n`); } catch { log('::warning::The job summary could not be written.'); }

  let commented = 'no';
  if (inputs && inputs.comment && env.GITHUB_EVENT_NAME === 'pull_request' && env.GITHUB_TOKEN && env.GITHUB_REPOSITORY && env.GITHUB_EVENT_PATH) {
    const event = readJson(fsm, env.GITHUB_EVENT_PATH);
    const number = event && event.pull_request && Number.isInteger(event.pull_request.number) ? event.pull_request.number : null;
    if (number && typeof fetchFn === 'function') {
      const result = await lib.upsertComment({ fetch: fetchFn, api: env.GITHUB_API_URL || 'https://api.github.com', repo: env.GITHUB_REPOSITORY, number, token: env.GITHUB_TOKEN, body: summary });
      commented = result.ok ? result.action : 'failed';
      if (!result.ok) log(`::warning::The pull request comment was not written: ${result.reason} (A pull request from a fork has a read-only token.)`);
    }
  }

  const set = (key, value) => { try { if (env.GITHUB_OUTPUT) fsm.appendFileSync(env.GITHUB_OUTPUT, `${key}=${String(value).replace(/[\r\n]+/g, ' ')}\n`); } catch { /* an output that cannot be written is not worth failing for */ } };
  set('exit-code', exit); set('report-dir', reportDir); set('commented', commented);
  set('passed', run ? run.summary.passed : 0); set('failed', run ? run.summary.failed : 0); set('blocked', run ? run.summary.blocked : 0);
  set('drift', drift ? drift.drift : false); set('drift-failed', drift ? drift.failed : false);
  if (junit.run) set('junit-path', junit.run);
  log(exit === 0 ? 'Reqzen: passed.' : `Reqzen: finished with exit code ${exit}.`);
  return { exit, run, drift, summary, commented, files: { ...files, ...Object.fromEntries(Object.entries(junit).map(([k, v]) => [`${k}Junit`, v])) } };
}

if (require.main === module) {
  runAction().then((r) => { process.exitCode = r.exit; });
}

module.exports = { runAction, runCli };
