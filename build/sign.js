'use strict';
// Signing helpers for a release (step S68). Secrets come from the environment (CI variables) only and are never printed or written.
//   node build/sign.js preflight --platform mac|win          which signing variables are missing (exit 1 when any)
//   node build/sign.js keygen --out DIR                      new feed signing key: writes DIR/release-key.pem (0600), prints the public entry for lib/update/release-keys.json
//   node build/sign.js make-feed --assets DIR --channel stable|beta --base-url URL [--notes FILE] [--rollout N] [--merge OLD.json] > feed.json
//   node build/sign.js sign-feed FILE --key-id ID [--key-env NAME]   signs FILE in place; the private key is read from the variable (default REQZEN_FEED_KEY)
//   node build/sign.js verify-feed FILE                      checks FILE against lib/update/release-keys.json
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { generateKeyPair, signFeed, verifyFeed, builtInKeys } = require('../lib/update/verify');
const { compareVersions } = require('../lib/update/feed');

const root = path.resolve(__dirname, '..');

/** The variables each platform's code signing needs. Either group of a pair is enough (a certificate, or the operating system's keychain). */
const REQUIRED = {
  mac: [['CSC_LINK', 'CSC_NAME'], ['CSC_KEY_PASSWORD', 'CSC_NAME'], ['APPLE_ID', 'APPLE_API_KEY'], ['APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_API_KEY_ID'], ['APPLE_TEAM_ID', 'APPLE_API_ISSUER']],
  win: [['WIN_CSC_LINK', 'CSC_LINK'], ['WIN_CSC_KEY_PASSWORD', 'CSC_KEY_PASSWORD']],
};

/** @returns {string[]} the names (never values) of variables that are missing for `platform`. */
function preflight(env, platform) {
  const groups = REQUIRED[platform];
  if (!groups) throw new Error('Choose mac or win.');
  return groups.filter((names) => !names.some((n) => typeof env[n] === 'string' && env[n].trim() !== '')).map((names) => names.join(' or '));
}

const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

/** "Reqzen-1.2.3-arm64.dmg" or "Reqzen-macOS-...-1.2.3-arm64.dmg" -> { platform, arch } from the file name. */
function classifyInstaller(name) {
  const lower = name.toLowerCase();
  const platform = lower.endsWith('.dmg') || lower.endsWith('.zip') && lower.includes('mac') ? 'darwin' : lower.endsWith('.exe') || lower.endsWith('.msi') ? 'win32' : lower.endsWith('.appimage') || lower.endsWith('.deb') ? 'linux' : '';
  const arch = /arm64|aarch64/.test(lower) ? 'arm64' : /x64|amd64|x86_64/.test(lower) ? 'x64' : '';
  return platform && arch ? { platform, arch } : null;
}

/** Release notes for `version` from a changelog ("## 1.2.3" sections), or ''. */
function notesFor(changelog, version) {
  const lines = String(changelog || '').replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex((l) => l.trim() === `## ${version}`);
  if (start === -1) return '';
  const end = lines.findIndex((l, i) => i > start && /^## /.test(l));
  return lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim().slice(0, 4000);
}

function makeFeed({ assetsDir, channel, baseUrl, config, changelog, rollout = 100, previous = null, now = new Date() }) {
  if (!['stable', 'beta'].includes(channel)) throw new Error('Channel must be stable or beta.');
  if (!/^https:\/\//.test(baseUrl)) throw new Error('The base address must start with https://.');
  const assets = [];
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  for (const file of walk(assetsDir).sort()) {
    const kind = classifyInstaller(path.basename(file));
    if (!kind) continue;
    assets.push({ ...kind, url: `${baseUrl.replace(/\/+$/, '')}/${encodeURIComponent(path.basename(file))}`, sha256: sha256(file), size: fs.statSync(file).size });
  }
  if (assets.length === 0) throw new Error('No installers were found in the assets folder.');
  const release = { version: config.version, date: now.toISOString().slice(0, 10), notes: notesFor(changelog, config.version), rolloutPercent: rollout, assets };
  const old = previous && previous.channels && previous.channels[channel] ? previous.channels[channel].releases.filter((r) => r.version !== config.version) : [];
  const releases = [release, ...old].sort((a, b) => compareVersions(b.version, a.version)).slice(0, 50);
  const channels = { ...(previous && previous.channels ? previous.channels : {}), [channel]: { releases } };
  return { format: 'reqzen-update-feed', formatVersion: 1, product: config.productName, generatedAt: now.toISOString(), channels };
}

function arg(argv, name) { const i = argv.indexOf(name); return i === -1 ? undefined : argv[i + 1]; }

function main(argv, env = process.env) {
  const [command] = argv;
  if (command === 'preflight') {
    const missing = preflight(env, arg(argv, '--platform') || '');
    for (const m of missing) console.error(`Missing signing variable: ${m}`);
    console.log(missing.length === 0 ? 'Signing variables are present.' : `${missing.length} signing setting${missing.length === 1 ? '' : 's'} missing.`);
    return missing.length === 0 ? 0 : 1;
  }
  if (command === 'keygen') {
    const out = path.resolve(arg(argv, '--out') || '');
    if (!arg(argv, '--out')) throw new Error('Give --out DIR, outside the repository.');
    if (out === root || out.startsWith(root + path.sep)) throw new Error('Write the private key outside the repository.');
    fs.mkdirSync(out, { recursive: true });
    const key = generateKeyPair(arg(argv, '--key-id') || `release-${new Date().getUTCFullYear()}`);
    fs.writeFileSync(path.join(out, 'release-key.pem'), key.privateKeyPem, { mode: 0o600 });
    console.log(JSON.stringify({ keyId: key.keyId, publicKey: key.publicKey }, null, 2));
    console.error(`Private key written to ${path.join(out, 'release-key.pem')}. Store it as the CI secret REQZEN_FEED_KEY, then delete the file.`);
    return 0;
  }
  if (command === 'make-feed') {
    const config = JSON.parse(fs.readFileSync(path.join(root, 'release.config.json'), 'utf8'));
    const notesFile = arg(argv, '--notes') || path.join(root, 'CHANGELOG.md');
    const mergeFile = arg(argv, '--merge');
    const feed = makeFeed({
      assetsDir: path.resolve(arg(argv, '--assets') || ''), channel: arg(argv, '--channel') || 'stable', baseUrl: arg(argv, '--base-url') || '', config,
      changelog: fs.existsSync(notesFile) ? fs.readFileSync(notesFile, 'utf8') : '', rollout: arg(argv, '--rollout') === undefined ? 100 : Number(arg(argv, '--rollout')),
      previous: mergeFile && fs.existsSync(mergeFile) ? JSON.parse(fs.readFileSync(mergeFile, 'utf8')) : null,
    });
    process.stdout.write(`${JSON.stringify(feed, null, 2)}\n`);
    return 0;
  }
  if (command === 'sign-feed') {
    const file = argv[1];
    const keyId = arg(argv, '--key-id');
    const name = arg(argv, '--key-env') || 'REQZEN_FEED_KEY';
    if (!file || !keyId) throw new Error('Usage: sign-feed FILE --key-id ID [--key-env NAME]');
    if (!env[name]) throw new Error(`The signing key variable ${name} is not set.`);
    const feed = JSON.parse(fs.readFileSync(file, 'utf8'));
    delete feed.signature;
    feed.signature = signFeed(feed, env[name].replace(/\\n/g, '\n'), keyId);
    fs.writeFileSync(file, `${JSON.stringify(feed, null, 2)}\n`);
    console.log(`Signed ${path.basename(file)} with key ${keyId}.`);
    return 0;
  }
  if (command === 'verify-feed') {
    const feed = JSON.parse(fs.readFileSync(argv[1], 'utf8'));
    const result = verifyFeed(feed, builtInKeys());
    console.log(result.ok ? `The feed is signed by ${result.keyId}.` : result.problem);
    return result.ok ? 0 : 1;
  }
  console.error('Usage: node build/sign.js <preflight|keygen|make-feed|sign-feed|verify-feed>');
  return 2;
}

if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (error) { console.error(error.message); process.exitCode = 1; }
}

module.exports = { preflight, classifyInstaller, notesFor, makeFeed, REQUIRED };
