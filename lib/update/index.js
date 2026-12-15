'use strict';
// The updater (step S68): check the signed feed, download an installer, verify it, hand it to the system, and keep a way back.
// Every outside effect (network, installing) is passed in, so the whole flow runs in tests with no network and no installer.
//
// Rules (docs/RELEASING.md): the feed signature and the installer checksum are verified BEFORE anything is installed; a major
// version is never installed without an explicit confirmation; a rollback is always offered; nothing runs unless the user asks.
const fs = require('node:fs');
const path = require('node:path');
const { parseFeed, chooseRelease, olderRelease, isAllowedUrl, CHANNELS } = require('./feed');
const { verifyFeed, verifyFile, builtInKeys } = require('./verify');
const { createStateStore, previousInstaller } = require('./rollback');

const safeName = (url) => {
  const base = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'installer');
  return base.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 120) || 'installer';
};

/**
 * @param {object} options
 *   dir: folder for state and downloads · currentVersion · platform · arch · installId (random, stays on this computer)
 *   feedUrl: '' when updates are not set up · trustedKeys: defaults to the keys in release-keys.json
 *   fetchFeed(url) -> Promise<string> · download(url, file, { maxBytes }) -> Promise<void> · install(file) -> Promise<{ok, problem?}>
 *   allowLoopback: tests only · now(): Date
 */
function createUpdater(options) {
  const o = { trustedKeys: builtInKeys(), allowLoopback: false, now: () => new Date(), ...options };
  const store = createStateStore(path.join(o.dir, 'update-state.json'));
  const urlOptions = { allowLoopback: o.allowLoopback };
  const fail = (problem, extra = {}) => ({ ok: false, problem, ...extra });

  async function loadFeed() {
    if (!o.feedUrl) return fail('Updates are not set up in this build.', { code: 'not-configured' });
    if (!isAllowedUrl(o.feedUrl, urlOptions)) return fail('The update address must use HTTPS.', { code: 'insecure-feed' });
    let text;
    try { text = await o.fetchFeed(o.feedUrl); } catch { return fail('The update feed could not be reached.', { code: 'offline' }); }
    // The signature is checked on the feed exactly as it was received, BEFORE anything in it is interpreted.
    let raw;
    try { raw = JSON.parse(text); } catch { return fail('The update feed is not valid JSON.', { code: 'bad-feed' }); }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fail('This is not a Reqzen update feed.', { code: 'bad-feed' });
    const signed = verifyFeed(raw, o.trustedKeys);
    if (!signed.ok) return fail(signed.problem, { code: 'bad-signature' });
    const parsed = parseFeed(text, urlOptions);
    if (!parsed.ok) return fail(parsed.problems[0] || 'The update feed could not be read.', { code: 'bad-feed' });
    return { ok: true, feed: parsed.feed, keyId: signed.keyId };
  }

  const describe = (choice) => ({ status: choice.status, reason: choice.reason, majorChange: choice.majorChange, release: choice.release ? { version: choice.release.version, date: choice.release.date, notes: choice.release.notes } : null });

  async function download(asset, version) {
    const folder = path.join(o.dir, 'downloads', version);
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, safeName(asset.url));
    await o.download(asset.url, file, { maxBytes: asset.size });
    const checked = await verifyFile(file, asset);
    if (!checked.ok) { fs.rmSync(file, { force: true }); return fail(checked.problem, { code: 'bad-installer' }); }
    return { ok: true, file };
  }

  return {
    status() {
      const s = store.read();
      return { configured: Boolean(o.feedUrl), canVerify: o.trustedKeys.length > 0, channel: s.channel, channels: CHANNELS, lastCheck: s.lastCheck, currentVersion: o.currentVersion, history: s.history.map((h) => ({ version: h.version, installedAt: h.installedAt })) };
    },
    setChannel(channel) { if (!CHANNELS.includes(channel)) return fail('Choose stable or beta.'); store.setChannel(channel); return { ok: true, channel }; },

    /** Looks for an update. Installs nothing. */
    async check() {
      const loaded = await loadFeed();
      if (!loaded.ok) return loaded;
      const { channel } = store.read();
      store.setLastCheck(o.now().toISOString());
      return { ok: true, channel, ...describe(chooseRelease({ feed: loaded.feed, channel, current: o.currentVersion, platform: o.platform, arch: o.arch, installId: o.installId })) };
    },

    /** Downloads, verifies and installs the update. A major version needs `confirmMajor: true`. */
    async apply({ confirmMajor = false } = {}) {
      const loaded = await loadFeed();
      if (!loaded.ok) return loaded;
      const { channel } = store.read();
      const choice = chooseRelease({ feed: loaded.feed, channel, current: o.currentVersion, platform: o.platform, arch: o.arch, installId: o.installId });
      if (choice.status !== 'available') return fail(choice.reason, { code: choice.status });
      if (choice.majorChange && confirmMajor !== true) return fail(choice.reason, { code: 'needs-confirmation', majorChange: true, release: describe(choice).release });
      const got = await download(choice.asset, choice.release.version);
      if (!got.ok) return got;
      const installed = await o.install(got.file);
      if (!installed || installed.ok !== true) return fail((installed && installed.problem) || 'The installer could not be started.', { code: 'install-failed' });
      store.recordInstalled({ version: choice.release.version, file: got.file, sha256: choice.asset.sha256, installedAt: o.now().toISOString() });
      return { ok: true, version: choice.release.version };
    },

    /** Goes back to the previous version: a kept installer that still matches its checksum, else the newest older release in the signed feed. */
    async rollback() {
      const kept = await previousInstaller(store, o.currentVersion);
      if (kept) {
        const done = await o.install(kept.file);
        return done && done.ok === true ? { ok: true, version: kept.version, source: 'kept' } : fail((done && done.problem) || 'The installer could not be started.', { code: 'install-failed' });
      }
      const loaded = await loadFeed();
      if (!loaded.ok) return loaded;
      const { channel } = store.read();
      const older = olderRelease({ feed: loaded.feed, channel, current: o.currentVersion, platform: o.platform, arch: o.arch });
      if (!older) return fail('There is no earlier version to go back to.', { code: 'no-previous' });
      const got = await download(older.asset, older.release.version);
      if (!got.ok) return got;
      const done = await o.install(got.file);
      if (!done || done.ok !== true) return fail((done && done.problem) || 'The installer could not be started.', { code: 'install-failed' });
      return { ok: true, version: older.release.version, source: 'feed' };
    },
  };
}

module.exports = { createUpdater };
