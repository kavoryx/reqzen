'use strict';
// The update feed (step S68, SEC-N21): one JSON file that lists releases per channel. It is signed (verify.js), so
// everything here treats the content as untrusted until the signature has been checked, and never throws on bad input.
//
//   { format: "reqzen-update-feed", formatVersion: 1, product, generatedAt,
//     channels: { stable: { releases: [ { version, date, notes, rolloutPercent?, assets: [ { platform, arch, url, sha256, size } ] } ] }, beta: {...} },
//     signature: { algorithm: "ed25519", keyId, value } }
const crypto = require('node:crypto');

const LIMITS = Object.freeze({ bytes: 512 * 1024, releases: 200, assets: 12, notes: 4000, url: 1000 });
const CHANNELS = Object.freeze(['stable', 'beta']);
const PLATFORMS = Object.freeze(['darwin', 'win32', 'linux']);
const ARCHES = Object.freeze(['x64', 'arm64']);
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const SHA256 = /^[a-f0-9]{64}$/;

function parseVersion(text) {
  const m = SEMVER.exec(String(text));
  return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] || '' } : null;
}

/** -1, 0 or 1. A version with a pre-release tag (1.2.0-beta.1) is older than the same version without it. Unparseable versions sort lowest. */
function compareVersions(a, b) {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return x ? 1 : y ? -1 : 0;
  for (const key of ['major', 'minor', 'patch']) if (x[key] !== y[key]) return x[key] < y[key] ? -1 : 1;
  if (x.pre === y.pre) return 0;
  if (x.pre === '') return 1;
  if (y.pre === '') return -1;
  return x.pre < y.pre ? -1 : 1;
}

const majorOf = (v) => { const p = parseVersion(v); return p ? p.major : 0; };

/** Whether an address may be used for the feed or an installer: HTTPS, or plain HTTP to this computer when `allowLoopback` is set (tests). */
function isAllowedUrl(value, { allowLoopback = false } = {}) {
  if (typeof value !== 'string' || value.length > LIMITS.url) return false;
  let url;
  try { url = new URL(value); } catch { return false; }
  if (url.username || url.password) return false;
  if (url.protocol === 'https:') return true;
  return allowLoopback && url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
}

/** @returns {{ok: boolean, feed?: object, problems: string[]}} */
function parseFeed(text, options = {}) {
  const problems = [];
  if (typeof text !== 'string' || Buffer.byteLength(text) > LIMITS.bytes) return { ok: false, problems: ['The update feed is missing or too large.'] };
  let raw;
  try { raw = JSON.parse(text); } catch { return { ok: false, problems: ['The update feed is not valid JSON.'] }; }
  if (!raw || typeof raw !== 'object' || raw.format !== 'reqzen-update-feed' || raw.formatVersion !== 1) return { ok: false, problems: ['This is not a Reqzen update feed.'] };
  const channels = {};
  for (const name of CHANNELS) {
    const source = raw.channels && raw.channels[name];
    if (source === undefined) continue;
    const list = source && Array.isArray(source.releases) ? source.releases : null;
    if (!list || list.length > LIMITS.releases) { problems.push(`Channel ${name}: the release list is missing or too long.`); continue; }
    const releases = [];
    for (const r of list) {
      const version = r && typeof r.version === 'string' ? r.version : '';
      if (!parseVersion(version)) { problems.push(`Channel ${name}: "${String(version).slice(0, 30)}" is not a version.`); continue; }
      const assets = [];
      for (const a of (Array.isArray(r.assets) ? r.assets.slice(0, LIMITS.assets) : [])) {
        const ok = a && PLATFORMS.includes(a.platform) && ARCHES.includes(a.arch) && isAllowedUrl(a.url, options) && SHA256.test(String(a.sha256 || '')) && Number.isInteger(a.size) && a.size > 0 && a.size <= 4 * 1024 * 1024 * 1024;
        if (!ok) { problems.push(`Release ${version}: an installer entry is incomplete or not served over HTTPS.`); continue; }
        assets.push({ platform: a.platform, arch: a.arch, url: a.url, sha256: a.sha256, size: a.size });
      }
      const rollout = r.rolloutPercent === undefined ? 100 : r.rolloutPercent;
      if (!Number.isInteger(rollout) || rollout < 0 || rollout > 100) { problems.push(`Release ${version}: the rollout percentage must be 0 to 100.`); continue; }
      releases.push({ version, date: typeof r.date === 'string' ? r.date.slice(0, 40) : '', notes: typeof r.notes === 'string' ? r.notes.slice(0, LIMITS.notes) : '', rolloutPercent: rollout, assets });
    }
    channels[name] = { releases };
  }
  if (Object.keys(channels).length === 0 && problems.length === 0) problems.push('The update feed lists no channels.');
  const signature = raw.signature && typeof raw.signature === 'object' ? { algorithm: String(raw.signature.algorithm || ''), keyId: String(raw.signature.keyId || ''), value: String(raw.signature.value || '') } : null;
  return { ok: Object.keys(channels).length > 0, feed: { format: 'reqzen-update-feed', formatVersion: 1, product: typeof raw.product === 'string' ? raw.product.slice(0, 80) : '', generatedAt: typeof raw.generatedAt === 'string' ? raw.generatedAt.slice(0, 40) : '', channels, signature }, problems };
}

/** A stable number 0 to 99 for one computer and one release, so a staged rollout reaches the same computers every time it is checked. */
function bucketOf(installId, version) {
  const digest = crypto.createHash('sha256').update(`${installId}\u0000${version}`).digest();
  return digest.readUInt32BE(0) % 100;
}

/**
 * What an update check should say. Never auto-updates across a major version: the result then needs a confirmation.
 * status: "none" | "available" | "staged" | "no-installer"
 */
function chooseRelease({ feed, channel, current, platform, arch, installId }) {
  const list = feed && feed.channels && feed.channels[channel] ? feed.channels[channel].releases : [];
  const newer = list.filter((r) => compareVersions(r.version, current) > 0).sort((a, b) => compareVersions(b.version, a.version));
  if (newer.length === 0) return { status: 'none', release: null, asset: null, majorChange: false, reason: 'You have the latest version.' };
  const eligible = newer.filter((r) => bucketOf(installId, r.version) < r.rolloutPercent);
  if (eligible.length === 0) return { status: 'staged', release: newer[0], asset: null, majorChange: false, reason: `Version ${newer[0].version} is rolling out in stages and has not reached this computer yet.` };
  const withInstaller = eligible.find((r) => r.assets.some((a) => a.platform === platform && a.arch === arch));
  if (!withInstaller) return { status: 'no-installer', release: eligible[0], asset: null, majorChange: false, reason: `Version ${eligible[0].version} has no installer for this computer (${platform}, ${arch}).` };
  const asset = withInstaller.assets.find((a) => a.platform === platform && a.arch === arch);
  const majorChange = majorOf(withInstaller.version) > majorOf(current);
  return { status: 'available', release: withInstaller, asset, majorChange, reason: majorChange ? `Version ${withInstaller.version} is a major update. It is only installed after you confirm.` : `Version ${withInstaller.version} is available.` };
}

/** The newest release older than the current version that has an installer for this computer, for a rollback. */
function olderRelease({ feed, channel, current, platform, arch }) {
  const list = feed && feed.channels && feed.channels[channel] ? feed.channels[channel].releases : [];
  const found = list.filter((r) => compareVersions(r.version, current) < 0 && r.assets.some((a) => a.platform === platform && a.arch === arch)).sort((a, b) => compareVersions(b.version, a.version))[0];
  return found ? { release: found, asset: found.assets.find((a) => a.platform === platform && a.arch === arch) } : null;
}

module.exports = { LIMITS, CHANNELS, parseFeed, parseVersion, compareVersions, majorOf, bucketOf, chooseRelease, olderRelease, isAllowedUrl };
