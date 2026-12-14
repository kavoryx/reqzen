'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const signature = require('../../lib/rulePacks/signature');

const EXAMPLE = path.join(__dirname, '..', '..', 'lib', 'rulePacks', 'examples', 'micronaut-java.json');
/** A fresh copy of the example third-party pack: Micronaut annotations for Java, with two fixtures and their expected operations. */
const micronaut = () => JSON.parse(fs.readFileSync(EXAMPLE, 'utf8'));
/** The same pack signed with a new key. Returns { pack, key } where key = { publicKey, privateKeyPem }. */
function signed(pack = micronaut(), key = signature.generateKeyPair()) {
  pack.manifest.signature = signature.sign(pack, key.privateKeyPem, key.publicKey);
  return { pack, key };
}
const tmp = (t, prefix = 'reqzen-packs-') => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };
const walk = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)])) : []);
module.exports = { micronaut, signed, tmp, walk, EXAMPLE };
