'use strict';
// The logic of the Reqzen CI action (step S45). Everything that touches the outside world (the CLI process, the files, the GitHub API,
// the log) is passed in, so the tests run it with a fake CLI and a fake API. There are no dependencies: the CLI it runs is the one in the
// same checkout as this action (cli/index.js), and the CLI uses only Node's own modules, so there is nothing to install or download.
//
// Secrets: the access token is read from the process environment (REQZEN_TOKEN, REQZEN_TOKEN_<ENV>) that the workflow sets from the CI
// secret store. It is never an input. Each secret is masked in the log with ::add-mask:: before anything runs, and every line the action
// prints, every report and the pull request comment go through the same redaction as the CLI.
const path = require('node:path');
const { createRedactor } = require('../../cli/redact');
const output = require('../../cli/output');

const MARKER = '<!-- reqzen-ci-report -->';
const MAX_COMMENT = 60000;
const MAX_ROWS = 50;
const SAFE_LIST = /^[A-Za-z0-9_.,\- ]{0,300}$/;
const SAFE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.\-/ ]{0,199}$/; // never starts with "-" so a value cannot be read as a CLI option

class ActionError extends Error { constructor(message, code = 3) { super(message); this.name = 'ActionError'; this.exitCode = code; } }

/** The workflow's inputs from INPUT_* variables (GitHub sets them from `with:`). */
function readInputs(env) {
  const get = (name) => String(env[`INPUT_${name.toUpperCase().replace(/ /g, '_').replace(/-/g, '_')}`] || '').trim();
  const bool = (name, fallback) => { const v = get(name).toLowerCase(); return v === '' ? fallback : v === 'true'; };
  const inputs = {
    flow: get('flow'), catalog: get('catalog'), environment: get('environment'), envFile: get('env-file'), data: get('data'),
    allowWrite: bool('allow-write', false), allowEnv: get('allow-env'), baseline: get('baseline'), scanPath: get('scan-path'), rules: get('rules'),
    failOn: get('fail-on') || 'breaking', comment: bool('comment', true), reportDir: get('report-dir') || 'reqzen-report', flowName: get('flow-name'), service: get('service'),
  };
  if (!inputs.flow && !inputs.baseline) throw new ActionError('Give a flow to run (flow:) or a baseline snapshot to check for drift (baseline:).');
  if (inputs.flow && !inputs.environment) throw new ActionError('Give the environment to run in (environment:).');
  if (inputs.flow && !inputs.catalog && !inputs.scanPath) throw new ActionError('Give the catalog snapshot (catalog:) or a folder to scan (scan-path:).');
  if (inputs.baseline && !inputs.scanPath && !inputs.catalog) throw new ActionError('Drift needs a current snapshot: give scan-path: to scan, or catalog: for an existing one.');
  if (!['breaking', 'any', 'none'].includes(inputs.failOn)) throw new ActionError('fail-on must be breaking, any or none.');
  if (!SAFE_LIST.test(inputs.allowEnv)) throw new ActionError('allow-env may only hold environment names separated by commas.');
  if (inputs.environment && !SAFE_NAME.test(inputs.environment)) throw new ActionError('environment holds characters that are not allowed.');
  if (inputs.flowName && !SAFE_NAME.test(inputs.flowName)) throw new ActionError('flow-name holds characters that are not allowed.');
  if (inputs.service && !SAFE_NAME.test(inputs.service)) throw new ActionError('service holds characters that are not allowed.');
  if (inputs.rules && !/^[a-z]{2,20}$/.test(inputs.rules)) throw new ActionError('rules must be a preset name such as spring.');
  return inputs;
}

/** A path from an input, kept inside the workspace. */
function inside(workspace, value, what) {
  if (value === '') return '';
  const resolved = path.resolve(workspace, value);
  const rel = path.relative(workspace, resolved);
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new ActionError(`${what} must be inside the repository (${value}).`);
  return resolved;
}

/** Secret values from the environment: REQZEN_TOKEN and REQZEN_TOKEN_<ENV>, plus the GitHub token. */
function secretsFrom(env) {
  return Object.entries(env).filter(([k, v]) => /^(REQZEN_TOKEN(_.+)?|GITHUB_TOKEN)$/.test(k) && typeof v === 'string' && v.length >= 4).map(([, v]) => v);
}

/** The first problem decides the job's exit code: configuration, then policy, then a failed test, then drift. */
function exitFor(codes) {
  for (const code of [3, 4, 1, 2]) if (codes.includes(code)) return code;
  return codes.some((c) => c !== 0) ? 3 : 0;
}

// --- Markdown ------------------------------------------------------------------------------------------------------------------------
const md = (value) => String(value == null ? '' : value).slice(0, 300).replace(/[\r\n]+/g, ' ').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/`/g, "'").replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/@/g, '@\u200b');
const word = { passed: 'Passed', failed: 'Failed', blocked: 'Blocked', skipped: 'Skipped' };

function runSection(run) {
  const t = run.summary;
  const lines = [`**Flow** \`${md(run.flow.name)}\` in **${md(run.environment.name)}**${run.environment.production ? ' (production)' : ''}`, '', `${t.passed} passed, ${t.failed} failed, ${t.blocked} blocked, ${t.skipped} skipped.`, ''];
  const rows = [];
  for (const it of run.iterations) for (const s of it.steps) rows.push({ it, s });
  if (rows.length) {
    lines.push('| Step | Result | Status | Note |', '|---|---|---|---|');
    for (const { it, s } of rows.slice(0, MAX_ROWS)) lines.push(`| ${run.iterations.length > 1 ? `#${it.index} ` : ''}${md(s.id)} ${md(s.method)} ${md(s.path || s.operationId)} | ${word[s.outcome] || md(s.outcome)} | ${s.status || ''} | ${md(s.message)} |`);
    if (rows.length > MAX_ROWS) lines.push('', `${rows.length - MAX_ROWS} more steps are in the report.`);
  }
  for (const it of run.iterations) if (it.status === 'blocked' && it.message) lines.push('', `Not run: ${md(it.message.replace(/^Not run:\s*/, ''))}`);
  return lines.join('\n');
}

function driftSection(d) {
  const lines = [`**Drift** between ${d.baselineOperations} baseline and ${d.currentOperations} current operations (fail on \`${d.failOn}\`).`, ''];
  const list = (title, rows, suffix = '') => { if (rows.length) { lines.push(`${title} (${rows.length}):`); for (const r of rows.slice(0, 20)) lines.push(`- \`${md(r.method)} ${md(r.path)}\`${suffix}`); if (rows.length > 20) lines.push(`- and ${rows.length - 20} more`); lines.push(''); } };
  list('Removed', d.removed, ' (breaking)'); list('Changed', d.changed); list('Added', d.added);
  if (d.graphql.length) { lines.push(`GraphQL (${d.graphql.length}):`); for (const f of d.graphql.slice(0, 20)) lines.push(`- ${md(f.severity)}: ${md(f.message)}`); lines.push(''); }
  lines.push(d.failed ? '**Drift fails the check.**' : d.drift ? 'Differences found, none fail the check.' : 'No drift.');
  return lines.join('\n');
}

/** The comment and job summary text. `run` and `drift` are CLI reports (or null). */
function buildSummary({ run, drift, exit, scan }) {
  const verdict = exit === 0 ? 'Passed' : exit === 4 ? 'Blocked by policy' : exit === 2 ? 'Drift found' : exit === 3 ? 'Configuration problem' : 'Failed';
  const parts = [MARKER, `## Reqzen: ${verdict}`, ''];
  if (scan) parts.push(`Scanned ${scan.operationCount} operations in ${scan.services.length} service${scan.services.length === 1 ? '' : 's'}.`, '');
  if (run) parts.push(runSection(run), '');
  if (drift) parts.push(driftSection(drift), '');
  if (!run && !drift) parts.push('Nothing ran. See the job log for the reason.', '');
  parts.push('<sub>Report: see the `reqzen-report` artifact. Secrets are removed from this text.</sub>');
  let text = parts.join('\n');
  if (text.length > MAX_COMMENT) text = `${text.slice(0, MAX_COMMENT - 100)}\n\n… shortened. The full report is in the artifact.`;
  return text;
}

// --- GitHub API -------------------------------------------------------------------------------------------------------------------------
/** Creates or updates the one Reqzen comment on a pull request. Returns { ok, action, reason }. A failure is a warning, never a failed job. */
async function upsertComment({ fetch, api, repo, number, token, body }) {
  const headers = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'x-github-api-version': '2022-11-28', 'user-agent': 'reqzen-ci-action' };
  const base = `${api}/repos/${repo}/issues`;
  try {
    let existing = null;
    for (let page = 1; page <= 5 && !existing; page += 1) {
      const res = await fetch(`${base}/${number}/comments?per_page=100&page=${page}`, { headers });
      if (!res.ok) return { ok: false, reason: `GitHub answered ${res.status} when listing comments.` };
      const list = await res.json();
      existing = list.find((c) => typeof c.body === 'string' && c.body.includes(MARKER)) || null;
      if (list.length < 100) break;
    }
    const res = existing
      ? await fetch(`${base}/comments/${existing.id}`, { method: 'PATCH', headers, body: JSON.stringify({ body }) })
      : await fetch(`${base}/${number}/comments`, { method: 'POST', headers, body: JSON.stringify({ body }) });
    return res.ok ? { ok: true, action: existing ? 'updated' : 'created' } : { ok: false, reason: `GitHub answered ${res.status} when writing the comment.` };
  } catch (error) { return { ok: false, reason: error instanceof Error ? error.message : 'The comment could not be written.' }; }
}

module.exports = { readInputs, inside, secretsFrom, exitFor, buildSummary, upsertComment, md, createRedactor, output, ActionError, MARKER, MAX_COMMENT };
