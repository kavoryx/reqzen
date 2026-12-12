// Guards for every window (SEC-A04): no new windows, no navigation away from the app, no permission prompts,
// and external links only after a confirmation that shows the full address.

const path = require('path');
const { pathToFileURL } = require('url');

const ALLOWED_EXTERNAL = new Set(['https:', 'mailto:']);

/** The parsed URL if it may be opened outside the app, otherwise null. Only https and mailto, no embedded credentials. */
function externalTarget(value) {
  let url;
  try { url = new URL(String(value)); } catch { return null; }
  if (!ALLOWED_EXTERNAL.has(url.protocol)) return null;
  if (url.protocol === 'https:' && (!url.hostname || url.username || url.password)) return null;
  return url;
}

/** True when the URL is the app's own page (the packaged index.html, ignoring hash and query). */
function isOwnUrl(value, appPageUrl) {
  try {
    const url = new URL(String(value));
    const own = new URL(appPageUrl);
    return url.protocol === 'file:' && url.pathname === own.pathname;
  } catch { return false; }
}

/** Asks first, showing the full URL, then opens it. Resolves true when it was opened. */
async function openExternalSafe(value, { shell, dialog, parent } = {}) {
  const url = externalTarget(value);
  if (!url) return false;
  const answer = await dialog.showMessageBox(parent || undefined, {
    type: 'question',
    buttons: ['Open', 'Cancel'],
    defaultId: 1,
    cancelId: 1,
    title: 'Open link',
    message: 'Open this link in your browser?',
    // The same three answers every Reqzen confirmation gives: what, where, and the exact address.
    detail: `What: A web link\nWhere: Your browser, outside Reqzen\nAddress: ${url.href}`,
    noLink: true,
  });
  if (answer.response !== 0) return false;
  await shell.openExternal(url.href);
  return true;
}

/** Guards for one webContents. */
function guardWebContents(contents, { appPageUrl, shell, dialog, getParent }) {
  contents.setWindowOpenHandler(({ url }) => {
    void openExternalSafe(url, { shell, dialog, parent: getParent && getParent(contents) });
    return { action: 'deny' };
  });
  const block = (event, url) => {
    if (isOwnUrl(url, appPageUrl)) return;
    event.preventDefault();
    void openExternalSafe(url, { shell, dialog, parent: getParent && getParent(contents) });
  };
  contents.on('will-navigate', (event, url) => block(event, typeof url === 'string' ? url : event.url));
  contents.on('will-redirect', (event, url) => block(event, typeof url === 'string' ? url : event.url));
}

/** Denies every permission request (camera, microphone, notifications, ...) for a session. */
function denyPermissions(session) {
  session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  session.setPermissionCheckHandler(() => false);
}

/** Installs all guards. Every web contents created later is covered, including future windows. */
function installGuards({ app, session, shell, dialog, BrowserWindow, root }) {
  const appPageUrl = pathToFileURL(path.join(root, 'app', 'renderer', 'index.html')).href;
  denyPermissions(session.defaultSession);
  const getParent = (contents) => (BrowserWindow ? BrowserWindow.fromWebContents(contents) : null);
  app.on('web-contents-created', (_event, contents) => guardWebContents(contents, { appPageUrl, shell, dialog, getParent }));
  return { appPageUrl };
}

module.exports = { externalTarget, isOwnUrl, openExternalSafe, guardWebContents, denyPermissions, installGuards };
