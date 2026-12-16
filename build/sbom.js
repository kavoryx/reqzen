'use strict';
// Software bill of materials (step S68): CycloneDX 1.5 JSON built from package-lock.json, no network.
//   node build/sbom.js [--out FILE]      default: ./sbom.cdx.json
// The output is deterministic (sorted, no clock) unless SOURCE_DATE_EPOCH is set, so two builds of the same commit give the
// same file (docs/RELEASING.md, reproducible-build notes). Pre-release and dev-only packages are marked "excluded" scope.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { readLock } = require('./licenses');

const root = path.resolve(__dirname, '..');

const purlOf = (name, version) => {
  const scoped = name.startsWith('@');
  const [scope, rest] = scoped ? name.slice(1).split('/') : [null, name];
  return `pkg:npm/${scoped ? `%40${encodeURIComponent(scope)}/` : ''}${encodeURIComponent(rest)}@${encodeURIComponent(version)}`;
};

/** "sha512-<base64>" -> { alg: 'SHA-512', content: '<hex>' } or null. */
function hashOf(integrity) {
  const m = /^(sha(?:256|384|512))-([A-Za-z0-9+/=]+)$/.exec(String(integrity || ''));
  if (!m) return null;
  return { alg: `SHA-${m[1].slice(3)}`, content: Buffer.from(m[2], 'base64').toString('hex') };
}

function build(lock, { name = 'Reqzen', version = '0.0.0', env = process.env } = {}) {
  const integrity = new Map();
  for (const [key, value] of Object.entries((lock && lock.packages) || {})) if (key) integrity.set(key, value && value.integrity);
  const seen = new Set();
  const components = [];
  for (const p of readLock(lock)) {
    const purl = purlOf(p.name, p.version);
    if (seen.has(purl)) continue;
    seen.add(purl);
    const hash = hashOf(integrity.get(p.location));
    components.push({
      type: 'library', 'bom-ref': purl, name: p.name, version: p.version, purl,
      scope: p.dev ? 'excluded' : (p.optional ? 'optional' : 'required'),
      ...(p.license ? { licenses: [{ expression: p.license }] } : {}),
      ...(hash ? { hashes: [{ alg: hash.alg, content: hash.content }] } : {}),
    });
  }
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify(components)).digest('hex');
  const epoch = Number(env.SOURCE_DATE_EPOCH);
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: `urn:uuid:${fingerprint.slice(0, 8)}-${fingerprint.slice(8, 12)}-4${fingerprint.slice(13, 16)}-8${fingerprint.slice(17, 20)}-${fingerprint.slice(20, 32)}`,
    version: 1,
    metadata: { ...(Number.isFinite(epoch) && epoch > 0 ? { timestamp: new Date(epoch * 1000).toISOString() } : {}), component: { type: 'application', 'bom-ref': `pkg:generic/${encodeURIComponent(name)}@${version}`, name, version } },
    components,
  };
}

function main(argv) {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const config = JSON.parse(fs.readFileSync(path.join(root, 'release.config.json'), 'utf8'));
  const outIndex = argv.indexOf('--out');
  const out = path.resolve(outIndex === -1 ? path.join(root, 'sbom.cdx.json') : argv[outIndex + 1]);
  const bom = build(lock, { name: config.productName, version: config.version });
  fs.writeFileSync(out, `${JSON.stringify(bom, null, 2)}\n`);
  console.log(`Wrote ${bom.components.length} components to ${path.relative(process.cwd(), out) || out}`);
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { build, purlOf, hashOf };
