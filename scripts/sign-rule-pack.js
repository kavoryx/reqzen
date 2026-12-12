#!/usr/bin/env node
'use strict';
// For rule-pack authors (step S47): make a key pair, or sign a pack. The private key stays on your computer and never goes in a pack.
//   node scripts/sign-rule-pack.js keygen <name>                 writes <name>.private.pem and <name>.public.txt
//   node scripts/sign-rule-pack.js sign <pack.json> <name>       signs the pack in place with <name>.private.pem
const fs = require('node:fs');
const signature = require('../lib/rulePacks/signature');
const { validatePack } = require('../lib/rulePacks/validate');

const [command, a, b] = process.argv.slice(2);
const fail = (message) => { process.stderr.write(`${message}\n`); process.exit(1); };

if (command === 'keygen' && a) {
  if (fs.existsSync(`${a}.private.pem`)) fail(`${a}.private.pem already exists; it was not replaced.`);
  const key = signature.generateKeyPair();
  fs.writeFileSync(`${a}.private.pem`, key.privateKeyPem, { mode: 0o600 });
  fs.writeFileSync(`${a}.public.txt`, `${key.publicKey}\n`);
  process.stdout.write(`Key fingerprint: ${signature.fingerprintOf(key.publicKey)}\nKeep ${a}.private.pem secret. Share the fingerprint so people can trust your packs.\n`);
} else if (command === 'sign' && a && b) {
  const pack = JSON.parse(fs.readFileSync(a, 'utf8'));
  const checked = validatePack(pack);
  if (!checked.ok) fail(`The pack has problems, so it was not signed:\n- ${checked.problems.join('\n- ')}`);
  const publicKey = fs.readFileSync(`${b}.public.txt`, 'utf8').trim();
  pack.manifest.signature = signature.sign(pack, fs.readFileSync(`${b}.private.pem`, 'utf8'), publicKey);
  fs.writeFileSync(a, `${JSON.stringify(pack, null, 2)}\n`);
  process.stdout.write(`Signed ${a}. Key fingerprint: ${signature.fingerprintOf(publicKey)}\n`);
} else fail('Usage:\n  node scripts/sign-rule-pack.js keygen <name>\n  node scripts/sign-rule-pack.js sign <pack.json> <name>');
