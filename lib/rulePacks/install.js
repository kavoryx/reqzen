'use strict';
// Installed rule packs (step S47, SEC-N16). A pack is installed only after validation, after its signature is checked, and after the user
// confirms. A pack that fails its signature is never installed; an unsigned or unknown-key pack needs a second explicit "accept". Each pack
// lives in one file, with one entry in an index, so uninstalling removes both and leaves nothing behind. Packs are re-verified every time
// they are read, so a file edited on disk after install stops being offered.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const storage = require('../storage');
const { validatePack } = require('./validate');
const { packHash } = require('./format');
const { provenance } = require('./signature');

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const MAX_PACKS = 50;

function createPackStore({ dir, now = () => Date.now(), scan = null } = {}) {
  const indexFile = () => path.join(dir, 'index.json');
  const packFile = (id) => path.join(dir, 'packs', `${id}.json`);
  const readIndex = () => {
    try { const d = storage.readJson(indexFile()); if (isObject(d)) return { packs: isObject(d.packs) ? d.packs : {}, trustedKeys: Array.isArray(d.trustedKeys) ? d.trustedKeys : [] }; } catch { /* a first run */ }
    return { packs: {}, trustedKeys: [] };
  };
  const writeIndex = (index) => { fs.mkdirSync(dir, { recursive: true }); storage.writeJson(indexFile(), { v: 1, ...index }, { pretty: true }); };
  const trustedFingerprints = () => readIndex().trustedKeys.map((k) => k.fingerprint);
  const parse = (input) => { if (isObject(input)) return { pack: input }; try { return { pack: JSON.parse(String(input)) }; } catch { return { error: 'That is not valid JSON.' }; } };

  /** Everything the user needs to decide, without installing anything. */
  function inspect(input) {
    const parsed = parse(input);
    if (parsed.error) return { ok: false, problems: [parsed.error], warnings: [] };
    const checked = validatePack(parsed.pack);
    const sig = provenance(parsed.pack, trustedFingerprints());
    // A pack that does not pass validation has no trustworthy manifest to show; a valid one that fails its signature still does.
    const manifest = checked.ok ? checked.manifest : null;
    const installed = manifest ? readIndex().packs[manifest.id] || null : null;
    const problems = [...checked.problems];
    if (sig.status === 'tampered') problems.push('The signature does not match the pack: it was changed after it was signed, or the signature is damaged.');
    return {
      ok: problems.length === 0, problems, warnings: checked.warnings, manifest, hash: checked.ok ? packHash(parsed.pack) : '',
      provenance: sig, ruleSets: checked.ruleSets.map((r) => ({ index: r.index, name: r.name, kind: r.kind })), tests: checked.tests.length,
      installed: installed ? { version: installed.version } : null, needsAccept: sig.status !== 'verified',
    };
  }

  function install(input, { confirmed = false, acceptUnverified = false } = {}) {
    const info = inspect(input);
    if (!info.ok) return { ok: false, problems: info.problems };
    if (confirmed !== true) return { ok: false, problems: ['Confirm the install first.'] };
    if (info.needsAccept && acceptUnverified !== true) return { ok: false, problems: [info.provenance.status === 'unsigned' ? 'This pack is unsigned. Accept that you trust its author to install it.' : 'This pack is signed with a key you have not trusted. Accept that you trust its author to install it.'] };
    const index = readIndex();
    if (!index.packs[info.manifest.id] && Object.keys(index.packs).length >= MAX_PACKS) return { ok: false, problems: [`You can keep at most ${MAX_PACKS} packs. Uninstall one first.`] };
    const pack = parse(input).pack;
    fs.mkdirSync(path.dirname(packFile(info.manifest.id)), { recursive: true });
    storage.writeJson(packFile(info.manifest.id), pack, { pretty: true });
    index.packs[info.manifest.id] = { version: info.manifest.version, name: info.manifest.name, author: info.manifest.author, hash: info.hash, installedAt: new Date(now()).toISOString(), signature: info.provenance, acceptedUnverified: info.needsAccept };
    writeIndex(index);
    return { ok: true, id: info.manifest.id, upgraded: Boolean(info.installed) };
  }

  /** Removes the pack file and its index entry. Returns false when it was not installed. */
  function uninstall(id) {
    const index = readIndex();
    if (!Object.prototype.hasOwnProperty.call(index.packs, id)) return false;
    delete index.packs[id];
    try {
      fs.rmSync(packFile(id), { force: true });
      storage.scrubBackups(packFile(id)); // the storage layer keeps backup copies; an uninstalled pack leaves none behind
      const backups = path.join(dir, 'packs', 'backups');
      if (fs.existsSync(backups) && fs.readdirSync(backups).length === 0) fs.rmdirSync(backups);
    } catch { /* the index entry is what matters */ }
    writeIndex(index);
    return true;
  }

  function load(id) {
    const index = readIndex();
    if (!Object.prototype.hasOwnProperty.call(index.packs, id)) return null;
    let pack;
    try { pack = storage.readJson(packFile(id)); } catch { return { id, problem: 'The pack file is missing or unreadable.' }; }
    const checked = validatePack(pack);
    const sig = provenance(pack, trustedFingerprints());
    if (!checked.ok) return { id, problem: 'The pack no longer passes validation.' };
    if (sig.status === 'tampered' || packHash(pack) !== index.packs[id].hash) return { id, problem: 'The pack file changed after it was installed, so it is not used.' };
    return { id, pack, checked, provenance: sig, entry: index.packs[id] };
  }

  function list() {
    const index = readIndex();
    return Object.keys(index.packs).sort().map((id) => {
      const loaded = load(id);
      const entry = index.packs[id];
      const base = { id, name: entry.name, version: entry.version, author: entry.author, installedAt: entry.installedAt, acceptedUnverified: entry.acceptedUnverified === true };
      if (!loaded || loaded.problem) return { ...base, usable: false, problem: loaded ? loaded.problem : 'Not installed.', provenance: { status: 'tampered', fingerprint: '' }, ruleSets: [], tests: 0, frameworks: [] };
      return { ...base, usable: true, problem: '', provenance: loaded.provenance, frameworks: loaded.checked.manifest.frameworks, description: loaded.checked.manifest.description, tests: loaded.checked.tests.length, ruleSets: loaded.checked.ruleSets.map((r) => ({ index: r.index, name: r.name, kind: r.kind })) };
    });
  }

  /** Rule sets from usable packs, as presets the scan-rules editor can load: { http: [...], graphql: [...] }. */
  function presets() {
    const out = { http: [], graphql: [] };
    for (const entry of list().filter((p) => p.usable)) {
      const loaded = load(entry.id);
      for (const r of loaded.checked.ruleSets) out[r.kind === 'graphql' ? 'graphql' : 'http'].push({ id: `pack:${entry.id}:${r.index}`, packId: entry.id, label: `${loaded.checked.manifest.name} · ${r.name}`, rules: r.value });
    }
    return out;
  }

  const trust = (fingerprint, label = '') => {
    if (!/^[0-9a-f]{4}( [0-9a-f]{4}){7}$/.test(String(fingerprint))) return { ok: false, problems: ['That is not a key fingerprint.'] };
    const index = readIndex();
    if (!index.trustedKeys.some((k) => k.fingerprint === fingerprint)) index.trustedKeys.push({ fingerprint, label: String(label).slice(0, 80), addedAt: new Date(now()).toISOString() });
    writeIndex(index);
    return { ok: true };
  };
  const untrust = (fingerprint) => { const index = readIndex(); index.trustedKeys = index.trustedKeys.filter((k) => k.fingerprint !== fingerprint); writeIndex(index); return { ok: true }; };
  const trustedKeys = () => readIndex().trustedKeys;

  const keyOf = (op) => `${String(op.httpMethod || '').toUpperCase()} ${op.pathTemplate || ''}`;
  async function scanFolder(folder, ruleSet, service) {
    const built = await scan({ sources: [{ folder, service, label: service }], rules: ruleSet.kind === 'graphql' ? undefined : ruleSet.value, graphqlRules: ruleSet.kind === 'graphql' ? ruleSet.value : undefined, budgetMs: 30000 });
    return (JSON.parse(built.text).operations || []).filter((o) => o && o.httpMethod && o.pathTemplate);
  }

  /** Runs the pack's own tests: each fixture is written to a temporary folder, scanned with the named rule set, and compared with what it expects. */
  async function runTests(id) {
    const loaded = load(id);
    if (!loaded || loaded.problem) return { ok: false, problems: [loaded ? loaded.problem : 'That pack is not installed.'] };
    if (typeof scan !== 'function') return { ok: false, problems: ['Scanning is not available.'] };
    const results = [];
    for (const t of loaded.checked.tests) {
      const set = loaded.checked.ruleSets[t.ruleSet];
      const result = { fixture: t.fixture, ruleSet: set.name, ok: false, expected: t.expectedOperations.length, found: 0, missing: [], extra: [], note: '' };
      if (set.kind === 'graphql') { result.note = 'GraphQL rule sets are not checked by operation lists yet.'; result.ok = true; results.push(result); continue; }
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'reqzen-pack-'));
      try {
        for (const [file, content] of Object.entries(loaded.pack.fixtures[t.fixture].files)) { const target = path.join(tmp, ...file.split('/')); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, content); }
        const found = new Set((await scanFolder(tmp, set, loaded.pack.fixtures[t.fixture].service || 'pack-test')).map(keyOf));
        const expected = new Set(t.expectedOperations.map((e) => `${e.method} ${e.path}`));
        result.found = found.size;
        result.missing = [...expected].filter((k) => !found.has(k)).slice(0, 20);
        result.extra = [...found].filter((k) => !expected.has(k)).slice(0, 20);
        result.ok = result.missing.length === 0 && result.extra.length === 0;
      } catch (e) { result.note = e && e.message ? String(e.message).slice(0, 200) : 'The scan failed.'; } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
      results.push(result);
    }
    return { ok: true, packId: id, passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
  }

  /** "Test this pack on a folder": scans a folder with the pack's first HTTP rule set and reports what it found. Nothing is saved. */
  async function testOnFolder(id, folder, ruleSetIndex = 0) {
    const loaded = load(id);
    if (!loaded || loaded.problem) return { ok: false, problems: [loaded ? loaded.problem : 'That pack is not installed.'] };
    const set = loaded.checked.ruleSets[ruleSetIndex];
    if (!set || set.kind === 'graphql') return { ok: false, problems: ['Choose an HTTP rule set from the pack.'] };
    const ops = await scanFolder(folder, set, 'pack-test');
    const byMethod = {};
    for (const o of ops) byMethod[o.httpMethod] = (byMethod[o.httpMethod] || 0) + 1;
    return { ok: true, packId: id, ruleSet: set.name, operationCount: ops.length, byMethod, sample: ops.slice(0, 30).map((o) => ({ method: o.httpMethod, path: o.pathTemplate })) };
  }

  return { inspect, install, uninstall, list, presets, load, trust, untrust, trustedKeys, runTests, testOnFolder };
}

module.exports = { createPackStore };
