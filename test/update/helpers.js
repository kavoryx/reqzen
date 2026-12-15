'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { generateKeyPair, signFeed } = require('../../lib/update/verify');

const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const tmp = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rz-upd-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

/** A signed feed for the tests. `installers` maps a version to the bytes the "server" will return for it. */
function makeFeed({ key = generateKeyPair('release-1'), releases, channel = 'stable', sign = true } = {}) {
  const installers = new Map();
  const list = releases.map(({ version, rolloutPercent, notes = `Notes ${version}`, platform = 'darwin', arch = 'arm64', bytes }) => {
    const content = bytes || Buffer.from(`installer-${version}`);
    const url = `https://updates.example.test/Reqzen-${version}-${arch}.dmg`;
    installers.set(url, content);
    return { version, date: '2026-12-01', notes, ...(rolloutPercent === undefined ? {} : { rolloutPercent }), assets: [{ platform, arch, url, sha256: sha(content), size: content.length }] };
  });
  const feed = { format: 'reqzen-update-feed', formatVersion: 1, product: 'Reqzen', generatedAt: '2026-12-01T00:00:00Z', channels: { [channel]: { releases: list } } };
  if (sign) feed.signature = signFeed(feed, key.privateKeyPem, key.keyId);
  return { feed, key, installers, trusted: [{ keyId: key.keyId, publicKey: key.publicKey }] };
}

/** An updater whose network and installer are fakes. `installed` lists what was handed to the system. */
function makeUpdater(t, { feedText, installers, trusted, currentVersion = '1.0.0', installId = 'computer-a', tamper } = {}) {
  const { createUpdater } = require('../../lib/update');
  const installed = [];
  const updater = createUpdater({
    dir: tmp(t), currentVersion, platform: 'darwin', arch: 'arm64', installId,
    feedUrl: 'https://updates.example.test/feed.json', trustedKeys: trusted,
    fetchFeed: async () => feedText,
    download: async (url, file) => { const bytes = installers.get(url); if (!bytes) throw new Error('404'); fs.writeFileSync(file, tamper ? tamper(bytes) : bytes); },
    install: async (file) => { installed.push(path.basename(file)); return { ok: true }; },
  });
  return { updater, installed };
}

module.exports = { sha, tmp, makeFeed, makeUpdater };
