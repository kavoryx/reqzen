'use strict';
// Third-party licence gate and notices (step S68, docs/15 section 3).
//   node build/licenses.js check                 fails (exit 1) on an unknown or incompatible licence
//   node build/licenses.js notices [--out FILE]  writes THIRD-PARTY-NOTICES.md (default: ./THIRD-PARTY-NOTICES.md)
// Reads package-lock.json (no network). Licence text comes from node_modules when it is installed. The policy is
// build/license-policy.json: allow, devAllow (build-time only), deny, bundled (dev packages that end up in the app), exceptions.
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const DRAFT = 'Draft only. Review required by Legal, Compliance, or relevant Omnissa control owner.';

/** Package names and versions from a lockfile (v2/v3). The root entry is skipped; nested copies are kept. */
function readLock(lock) {
  const out = [];
  for (const [key, value] of Object.entries((lock && lock.packages) || {})) {
    if (key === '' || !value || typeof value !== 'object') continue;
    const index = key.lastIndexOf('node_modules/');
    if (index === -1) continue;
    const name = key.slice(index + 'node_modules/'.length);
    out.push({ name, version: String(value.version || ''), license: typeof value.license === 'string' ? value.license : (value.license && value.license.type) || '', dev: value.dev === true, optional: value.optional === true, location: key });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version) || a.location.localeCompare(b.location));
}

const norm = (id) => String(id).replace(/\+$/, '').trim();

/** Evaluates an SPDX expression: "A OR B" needs one allowed side, "A AND B" needs both. Parentheses and "WITH x" are understood. */
function evaluate(expression, isOk) {
  const tokens = String(expression).replace(/\(/g, ' ( ').replace(/\)/g, ' ) ').split(/\s+/).filter(Boolean);
  let i = 0;
  let broken = false;
  const parseOr = () => { let value = parseAnd(); while (tokens[i] === 'OR') { i += 1; const next = parseAnd(); value = value || next; } return value; };
  const parseAnd = () => { let value = parseAtom(); while (tokens[i] === 'AND') { i += 1; const next = parseAtom(); value = value && next; } return value; };
  const parseAtom = () => {
    if (tokens[i] === '(') { i += 1; const value = parseOr(); if (tokens[i] === ')') i += 1; return value; }
    const id = tokens[i]; i += 1;
    if (!id || ['AND', 'OR', 'WITH', ')'].includes(id)) { broken = true; return false; }
    if (tokens[i] === 'WITH') i += 2;
    return isOk(norm(id));
  };
  const result = parseOr();
  return !broken && i >= tokens.length ? result : false;
}

/** @returns {{status: 'allowed'|'denied'|'unknown'|'excepted', reason: string}} */
function classify(pkg, policy) {
  const key = `${pkg.name}@${pkg.version}`;
  const exception = (policy.exceptions || {})[key] || (policy.exceptions || {})[pkg.name];
  if (exception) return { status: 'excepted', reason: String(exception) };
  const license = String(pkg.license || '').trim();
  if (!license || /^(UNLICENSED|SEE LICENSE|UNKNOWN|NONE)/i.test(license)) return { status: 'unknown', reason: 'no licence is declared' };
  const bundled = !pkg.dev || (policy.bundled || []).includes(pkg.name);
  const allowed = new Set([...(policy.allow || []), ...(bundled ? [] : (policy.devAllow || []))]);
  const denied = new Set(policy.deny || []);
  if (evaluate(license, (id) => allowed.has(id))) return { status: 'allowed', reason: license };
  const ids = license.replace(/[()]/g, ' ').split(/\s+(?:AND|OR|WITH)\s+|\s+/).map(norm).filter(Boolean);
  if (ids.some((id) => denied.has(id))) return { status: 'denied', reason: `${license} is not compatible with the policy` };
  if (ids.every((id) => (policy.devAllow || []).includes(id)) && bundled) return { status: 'denied', reason: `${license} is only allowed for build tools, and this package ships in the app` };
  return { status: 'unknown', reason: `${license} is not in the policy list` };
}

function check(lock, policy) {
  const packages = readLock(lock);
  const results = packages.map((p) => ({ ...p, ...classify(p, policy) }));
  const failures = results.filter((r) => r.status === 'denied' || r.status === 'unknown');
  return { ok: failures.length === 0, total: results.length, failures, results };
}

function licenseText(name, nodeModules) {
  const dir = path.join(nodeModules, name);
  try {
    const file = fs.readdirSync(dir).find((f) => /^(licen[sc]e|copying)(\.|$)/i.test(f));
    if (file) return fs.readFileSync(path.join(dir, file), 'utf8').replace(/\r\n?/g, '\n').trim().slice(0, 20000);
  } catch { /* not installed: the SPDX id is listed instead */ }
  return '';
}

/** THIRD-PARTY-NOTICES.md: the packages that ship in the app (not dev-only tools), with licence text when it is available. */
function notices(lock, policy, { nodeModules = path.join(root, 'node_modules'), product = 'Reqzen' } = {}) {
  const shipped = readLock(lock).filter((p) => !p.dev || (policy.bundled || []).includes(p.name));
  const seen = new Set();
  const lines = [`# Third-party notices for ${product}`, '', `> ${DRAFT}`, '', 'This file lists open-source packages that are part of the application and their licences. It is generated by `node build/licenses.js notices`; do not edit it by hand.', ''];
  if (shipped.length === 0) lines.push('No third-party packages are bundled in the application itself.', '');
  for (const p of shipped) {
    const id = `${p.name}@${p.version}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const text = licenseText(p.name, nodeModules);
    lines.push(`## ${p.name} ${p.version}`, '', `Licence: ${p.license || 'not declared'}`, '');
    if (text) lines.push('```text', text, '```', '');
  }
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n')}\n`;
}

function main(argv) {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const policy = JSON.parse(fs.readFileSync(path.join(__dirname, 'license-policy.json'), 'utf8'));
  const [command] = argv;
  if (command === 'check') {
    const result = check(lock, policy);
    for (const f of result.failures) console.error(`${f.status.toUpperCase()}  ${f.name}@${f.version}: ${f.reason}`);
    console.log(`${result.total} packages checked, ${result.failures.length} problem${result.failures.length === 1 ? '' : 's'}.`);
    return result.ok ? 0 : 1;
  }
  if (command === 'notices') {
    const outIndex = argv.indexOf('--out');
    const out = path.resolve(outIndex === -1 ? path.join(root, 'THIRD-PARTY-NOTICES.md') : argv[outIndex + 1]);
    fs.writeFileSync(out, notices(lock, policy));
    console.log(`Wrote ${path.relative(process.cwd(), out) || out}`);
    return 0;
  }
  console.error('Usage: node build/licenses.js <check|notices [--out FILE]>');
  return 2;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { readLock, evaluate, classify, check, notices, DRAFT };
