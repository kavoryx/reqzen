'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const sig = require('../../lib/rulePacks/signature');
const { canonical, packHash } = require('../../lib/rulePacks/format');
const { micronaut, signed } = require('./helpers');

test('a signed pack verifies, and an unsigned one says so', () => {
  const { pack, key } = signed();
  const v = sig.verify(pack);
  assert.equal(v.status, 'valid');
  assert.match(v.fingerprint, /^[0-9a-f]{4}( [0-9a-f]{4}){7}$/);
  assert.equal(v.fingerprint, sig.fingerprintOf(key.publicKey));
  assert.equal(sig.verify(micronaut()).status, 'unsigned');
});

test('any change after signing is detected: rules, manifest, tests, fixtures, even one character', () => {
  const edits = [
    (p) => { p.rules[0].classMarkers.push('Evil'); }, (p) => { p.manifest.name = 'Other'; }, (p) => { p.manifest.version = '9.9.9'; },
    (p) => { p.tests[0].expectedOperations.pop(); }, (p) => { p.fixtures.orders.files['src/main/java/acme/orders/OrdersController.java'] += ' '; }, (p) => { p.rules[0].skipFilePattern = 'x'; },
  ];
  for (const edit of edits) { const { pack } = signed(); edit(pack); assert.equal(sig.verify(pack).status, 'tampered', String(edit)); }
});

test('swapping the key or damaging the signature is tampering, never a pass', () => {
  const { pack } = signed();
  const other = sig.generateKeyPair();
  assert.equal(sig.verify({ ...pack, manifest: { ...pack.manifest, signature: { ...pack.manifest.signature, publicKey: other.publicKey } } }).status, 'tampered');
  for (const bad of [{ ...pack.manifest.signature, value: 'AAAA' }, { ...pack.manifest.signature, algorithm: 'rsa' }, { algorithm: 'ed25519' }, 'text', 5, { ...pack.manifest.signature, publicKey: '!!' }]) {
    assert.equal(sig.verify({ ...pack, manifest: { ...pack.manifest, signature: bad } }).status, 'tampered', JSON.stringify(bad).slice(0, 40));
  }
  assert.equal(sig.verify({ ...pack, manifest: { ...pack.manifest, signature: null } }).status, 'unsigned');
});

test('signing does not depend on key order or on the signature field itself', () => {
  const { pack } = signed();
  const reordered = JSON.parse(JSON.stringify({ fixtures: pack.fixtures, tests: pack.tests, rules: pack.rules, manifest: Object.fromEntries(Object.entries(pack.manifest).reverse()) }));
  assert.equal(sig.verify(reordered).status, 'valid');
  assert.equal(packHash(reordered), packHash(pack));
  assert.equal(canonical({ b: 1, a: [2, { d: 1, c: 2 }] }), '{"a":[2,{"c":2,"d":1}],"b":1}');
  assert.throws(() => canonical({ n: NaN }));
});

test('valid is not the same as trusted: provenance needs a key the user has accepted', () => {
  const { pack } = signed();
  const { fingerprint } = sig.verify(pack);
  assert.deepEqual(sig.provenance(pack, []), { status: 'signed-untrusted', fingerprint });
  assert.equal(sig.provenance(pack, [fingerprint]).status, 'verified');
  assert.equal(sig.provenance(pack, ['0000 0000 0000 0000 0000 0000 0000 0000']).status, 'signed-untrusted');
  assert.equal(sig.provenance(micronaut(), [fingerprint]).status, 'unsigned');
  pack.rules[0].name = 'changed';
  assert.equal(sig.provenance(pack, [fingerprint]).status, 'tampered', 'a trusted key does not excuse a changed pack');
});
