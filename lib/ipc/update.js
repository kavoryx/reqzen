// About, updates and consent (step S68). Updates are manual: nothing is fetched until the user asks, and nothing is installed
// until the signed feed and the installer checksum have both been verified (lib/update). Consent wording is versioned (lib/consent).
module.exports = function register(ctx) {
  const { app, ipcMain, shell } = require('electron');
  const crypto = require('node:crypto');
  const fs = require('node:fs');
  const path = require('node:path');
  const { createUpdater } = require('../update');
  const { createTransport } = require('../update/transport');
  const { createConsentStore } = require('../consent');
  const release = require('../../release.config.json');
  const root = path.join(__dirname, '..', '..');

  const readText = (name, max) => { try { const file = path.join(root, name); return fs.statSync(file).size <= max ? fs.readFileSync(file, 'utf8') : ''; } catch { return ''; } };
  const consent = () => createConsentStore(ctx.consentFile || path.join(app.getPath('userData'), 'consent.json'));
  ctx.consent = consent;

  // A random id that stays on this computer. It only decides which staged-rollout group this computer is in; it is never sent anywhere.
  function installId(dir) {
    const file = path.join(dir, 'install-id');
    try { const id = fs.readFileSync(file, 'utf8').trim(); if (/^[0-9a-f-]{36}$/.test(id)) return id; } catch { /* first use */ }
    const id = crypto.randomUUID();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, id, { mode: 0o600 });
    return id;
  }

  let updater = null;
  function getUpdater() {
    if (updater) return updater;
    const dir = ctx.updatesDir || path.join(app.getPath('userData'), 'updates');
    const transport = ctx.updateTransport || createTransport();
    updater = ctx.updater || createUpdater({
      dir, currentVersion: release.version, platform: process.platform, arch: process.arch, installId: installId(dir),
      feedUrl: (release.updates && release.updates.feedUrl) || '',
      fetchFeed: (url) => transport.fetchText(url),
      download: (url, file, opts) => transport.downloadFile(url, file, opts),
      // The verified installer is opened by the operating system (a disk image on macOS, the installer on Windows). The user finishes the install.
      install: async (file) => { const problem = await shell.openPath(file); return problem ? { ok: false, problem: 'The installer could not be opened.' } : { ok: true }; },
    });
    return updater;
  }

  ipcMain.handle('about:info', () => {
    const changelog = readText('CHANGELOG.md', 512 * 1024);
    const section = (title) => { const lines = changelog.replace(/\r\n?/g, '\n').split('\n'); const i = lines.findIndex((l) => l.trim() === `## ${title}`); if (i === -1) return ''; const j = lines.findIndex((l, k) => k > i && /^## /.test(l)); return lines.slice(i + 1, j === -1 ? undefined : j).join('\n').trim(); };
    return {
      ok: true, name: release.productName, version: release.version, license: 'MIT', licenseText: readText('LICENSE', 20000).trim(),
      noticesAvailable: fs.existsSync(path.join(root, 'THIRD-PARTY-NOTICES.md')),
      releaseNotes: section(release.version) || section('Unreleased'),
      privacySummary: 'Reqzen keeps your work on this computer. It sends data only to the APIs you address and, if you choose one, to an AI provider (with secrets masked first). Updates are checked only when you ask.',
      updates: getUpdater().status(),
    };
  });
  ipcMain.handle('about:notices', () => {
    const text = readText('THIRD-PARTY-NOTICES.md', 4 * 1024 * 1024);
    return text ? { ok: true, text } : { ok: false, problems: ['The third-party notices are generated when the app is built, so this copy does not include them.'] };
  });
  ipcMain.handle('update:status', () => ({ ok: true, ...getUpdater().status() }));
  ipcMain.handle('update:check', () => getUpdater().check());
  ipcMain.handle('update:apply', (_event, input) => getUpdater().apply({ confirmMajor: Boolean(input && input.confirmMajor === true) }));
  ipcMain.handle('update:rollback', (_event, input) => (input && input.confirm === true ? getUpdater().rollback() : { ok: false, problem: 'Confirm that you want to go back to the previous version.', code: 'needs-confirmation' }));
  ipcMain.handle('update:channel', (_event, input) => getUpdater().setChannel(input && input.channel));
  ipcMain.handle('consent:status', (_event, input) => consent().status(input && input.kind, input && input.subject));
  ipcMain.handle('consent:accept', (_event, input) => consent().accept(input && input.kind, input && input.subject, input && input.version));
};
