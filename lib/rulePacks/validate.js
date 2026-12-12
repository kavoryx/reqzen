'use strict';
// Static validation of a rule pack (step S47, SEC-N16). Nothing in a pack is ever run: every value must be plain JSON, every rule set goes
// through the same validator as a hand-written one (which checks each regular expression with checkRegex), and fixtures are inert text.
// The result lists every problem found, so a pack author can fix them in one pass.
const scanRules = require('../scanRules');
const { checkRegex } = require('../safeRegex');
const { LIMITS, ID, SEMVER, FORBIDDEN_KEYS, canonical } = require('./format');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Walks the whole pack once: only JSON types, no prototype keys, bounded depth and string length. Returns the problems found. */
function structure(value) {
  const problems = [];
  const walk = (v, depth, where) => {
    if (problems.length >= 20) return;
    if (depth > LIMITS.depth) { problems.push(`${where} is nested too deeply.`); return; }
    if (v === null || typeof v === 'boolean') return;
    if (typeof v === 'number') { if (!Number.isFinite(v)) problems.push(`${where} holds a number that is not finite.`); return; }
    if (typeof v === 'string') { if (v.length > LIMITS.fileBytes) problems.push(`${where} holds text that is too long.`); return; }
    if (Array.isArray(v)) { v.forEach((x, i) => walk(x, depth + 1, `${where}[${i}]`)); return; }
    if (isObject(v)) {
      for (const key of Object.keys(v)) {
        if (FORBIDDEN_KEYS.has(key)) { problems.push(`${where} uses the reserved key "${key}".`); continue; }
        walk(v[key], depth + 1, `${where}.${key}`);
      }
      return;
    }
    problems.push(`${where} is not plain data.`);
  };
  walk(value, 0, 'The pack');
  return problems;
}

const safeRelativePath = (p) => typeof p === 'string' && p.length > 0 && p.length <= 200 && !/[\\\0]/.test(p) && !p.startsWith('/') && !/^[A-Za-z]:/.test(p)
  && p.split('/').length <= 8 && p.split('/').every((s) => s !== '' && s !== '.' && s !== '..');

function validateManifest(m, problems) {
  if (!isObject(m)) { problems.push('The pack has no manifest.'); return null; }
  const out = { id: text(m.id, 64), version: text(m.version, 20), name: text(m.name, LIMITS.name), author: text(m.author, LIMITS.name), description: text(m.description, LIMITS.description) };
  if (!ID.test(out.id)) problems.push('The pack id must be 2 to 64 characters: lowercase letters, digits and hyphens, starting with a letter or digit.');
  if (!SEMVER.test(out.version)) problems.push('The version must look like 1.2.3.');
  if (!out.name) problems.push('The pack needs a name.');
  if (!out.author) problems.push('The pack needs an author.');
  const frameworks = Array.isArray(m.frameworks) ? m.frameworks : [];
  if (frameworks.length === 0 || frameworks.length > LIMITS.frameworks || frameworks.some((f) => typeof f !== 'string' || !f.trim() || f.length > 40)) problems.push('List up to 10 frameworks, each a short name.');
  out.frameworks = frameworks.filter((f) => typeof f === 'string').map((f) => f.trim().slice(0, 40)).slice(0, LIMITS.frameworks);
  return out;
}

function validateRules(rules, problems) {
  if (!Array.isArray(rules) || rules.length === 0 || rules.length > LIMITS.ruleSets) { problems.push(`A pack needs 1 to ${LIMITS.ruleSets} rule sets.`); return []; }
  const out = [];
  rules.forEach((set, i) => {
    if (!isObject(set)) { problems.push(`Rule set ${i + 1} is not an object.`); return; }
    const checked = scanRules.validate(set);
    if (checked.problems.length) { for (const p of checked.problems.slice(0, 5)) problems.push(`Rule set ${i + 1}: ${p}`); return; }
    // The validators already check every pattern they know; this is a second look at any other field that is named like a pattern.
    for (const [key, value] of Object.entries(set)) {
      if (/pattern$/i.test(key) && typeof value === 'string' && value !== '') { const r = checkRegex(value); if (!r.ok) problems.push(`Rule set ${i + 1}: ${key}: ${r.reason}`); }
    }
    out.push({ index: i, name: checked.value.name || `Rule set ${i + 1}`, kind: set.kind === 'graphql' ? 'graphql' : 'http', value: checked.value });
  });
  return out;
}

function validateFixtures(fixtures, problems) {
  const out = {};
  if (fixtures === undefined) return out;
  if (!isObject(fixtures) || Object.keys(fixtures).length > LIMITS.fixtures) { problems.push(`Fixtures must be an object with at most ${LIMITS.fixtures} entries.`); return out; }
  let total = 0;
  for (const [name, fixture] of Object.entries(fixtures)) {
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(name)) { problems.push(`Fixture name "${name.slice(0, 40)}" is not allowed.`); continue; }
    const files = isObject(fixture) && isObject(fixture.files) ? fixture.files : null;
    if (!files || Object.keys(files).length === 0 || Object.keys(files).length > LIMITS.fixtureFiles) { problems.push(`Fixture ${name} needs 1 to ${LIMITS.fixtureFiles} files.`); continue; }
    for (const [file, content] of Object.entries(files)) {
      if (!safeRelativePath(file)) { problems.push(`Fixture ${name}: "${String(file).slice(0, 60)}" is not a safe relative path.`); continue; }
      if (typeof content !== 'string' || Buffer.byteLength(content) > LIMITS.fileBytes) { problems.push(`Fixture ${name}: ${file} must be text of at most ${LIMITS.fileBytes / 1024} KB.`); continue; }
      total += Buffer.byteLength(content);
    }
    out[name] = fixture;
  }
  if (total > LIMITS.fixtureBytes) problems.push(`Fixtures are larger than ${LIMITS.fixtureBytes / 1024} KB in total.`);
  return out;
}

function validateTests(tests, fixtures, ruleCount, problems) {
  if (tests === undefined) return [];
  if (!Array.isArray(tests) || tests.length > LIMITS.tests) { problems.push(`Tests must be a list of at most ${LIMITS.tests}.`); return []; }
  const out = [];
  tests.forEach((t, i) => {
    const at = `Test ${i + 1}`;
    if (!isObject(t) || typeof t.fixture !== 'string' || !fixtures[t.fixture]) { problems.push(`${at} must name a fixture that the pack contains.`); return; }
    const ruleSet = t.ruleSet === undefined ? 0 : t.ruleSet;
    if (!Number.isInteger(ruleSet) || ruleSet < 0 || ruleSet >= ruleCount) { problems.push(`${at} uses a rule set that does not exist.`); return; }
    const expected = Array.isArray(t.expectedOperations) ? t.expectedOperations : null;
    if (!expected || expected.length > LIMITS.expected || expected.some((e) => !isObject(e) || !scanRules.METHOD_SET.includes(e.method) || typeof e.path !== 'string' || !e.path.startsWith('/') || e.path.length > 300)) {
      problems.push(`${at} needs expectedOperations as a list of { method, path } with a standard method and a path that starts with "/".`);
      return;
    }
    out.push({ fixture: t.fixture, ruleSet, expectedOperations: expected.map((e) => ({ method: e.method, path: e.path })) });
  });
  return out;
}

/** @returns {{ ok: boolean, problems: string[], warnings: string[], manifest: object|null, ruleSets: object[], tests: object[], fixtures: object }} */
function validatePack(pack) {
  const problems = [];
  const warnings = [];
  if (!isObject(pack)) return { ok: false, problems: ['A rule pack must be a JSON object.'], warnings, manifest: null, ruleSets: [], tests: [], fixtures: {} };
  let bytes = 0;
  try { bytes = Buffer.byteLength(canonical(pack)); } catch (e) { return { ok: false, problems: [`The pack is not plain JSON: ${e.message}`], warnings, manifest: null, ruleSets: [], tests: [], fixtures: {} }; }
  if (bytes > LIMITS.totalBytes) problems.push(`The pack is larger than ${LIMITS.totalBytes / 1024} KB.`);
  problems.push(...structure(pack));
  const known = new Set(['manifest', 'rules', 'tests', 'fixtures']);
  for (const key of Object.keys(pack)) if (!known.has(key)) problems.push(`The pack has an unknown top-level field "${key.slice(0, 40)}".`);
  const manifest = validateManifest(pack.manifest, problems);
  const ruleSets = problems.length > 20 ? [] : validateRules(pack.rules, problems);
  const fixtures = validateFixtures(pack.fixtures, problems);
  const tests = validateTests(pack.tests, fixtures, Array.isArray(pack.rules) ? pack.rules.length : 0, problems);
  if (tests.length === 0) warnings.push('The pack has no tests, so it cannot show that it works.');
  return { ok: problems.length === 0, problems: problems.slice(0, 30), warnings, manifest, ruleSets, tests, fixtures };
}

module.exports = { validatePack, safeRelativePath, structure };
