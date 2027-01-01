const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const links = require('../lib/externalLinks');

const appPage = pathToFileURL(path.join('/app', 'app', 'renderer', 'index.html')).href;

test('only https and mailto may leave the app', () => {
  assert.ok(links.externalTarget('https://example.test/a?b=1'));
  assert.ok(links.externalTarget('mailto:someone@example.test'));
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'http://example.test', 'data:text/html,x', 'ftp://example.test', 'vbscript:x', 'https://user:pw@example.test', 'not a url', '', null, undefined, 'blob:https://example.test/x', 'chrome://settings']) {
    assert.equal(links.externalTarget(bad), null, String(bad));
  }
});

test('the app page is recognised, other pages are not', () => {
  assert.ok(links.isOwnUrl(`${appPage}#/settings`, appPage));
  assert.ok(links.isOwnUrl(`${appPage}?x=1`, appPage));
  assert.equal(links.isOwnUrl('file:///app/other.html', appPage), false);
  assert.equal(links.isOwnUrl('https://example.test/', appPage), false);
  assert.equal(links.isOwnUrl('javascript:1', appPage), false);
});

function fakeContents() {
  const handlers = {};
  return { handlers, setWindowOpenHandler(fn) { this.open = fn; }, on(name, fn) { handlers[name] = fn; } };
}
const harness = (response = 0) => {
  const opened = []; const asked = [];
  return {
    opened, asked,
    shell: { openExternal: async (u) => { opened.push(u); } },
    dialog: { showMessageBox: async (_p, options) => { asked.push(options); return { response }; } },
  };
};
const flush = () => new Promise((r) => setImmediate(r));

test('window.open is always denied; https goes through a confirmation that shows the full URL', async () => {
  const h = harness(0); const c = fakeContents();
  links.guardWebContents(c, { appPageUrl: appPage, ...h });
  assert.deepEqual(c.open({ url: 'https://example.test/path?q=1' }), { action: 'deny' });
  await flush();
  assert.ok(h.asked[0].detail.includes('Address: https://example.test/path?q=1'));
  assert.match(h.asked[0].detail, /^What: /);
  assert.deepEqual(h.opened, ['https://example.test/path?q=1']);
});

test('cancel opens nothing; javascript: and file: never ask and never open', async () => {
  const h = harness(1); const c = fakeContents();
  links.guardWebContents(c, { appPageUrl: appPage, ...h });
  c.open({ url: 'https://example.test/' });
  for (const bad of ['javascript:alert(1)', 'file:///etc/passwd']) assert.deepEqual(c.open({ url: bad }), { action: 'deny' });
  await flush();
  assert.equal(h.opened.length, 0);
  assert.equal(h.asked.length, 1);
});

test('will-navigate and will-redirect are blocked unless the target is the app page', async () => {
  const h = harness(1); const c = fakeContents();
  links.guardWebContents(c, { appPageUrl: appPage, ...h });
  for (const name of ['will-navigate', 'will-redirect']) {
    let prevented = false;
    c.handlers[name]({ preventDefault() { prevented = true; } }, 'https://example.test/');
    assert.equal(prevented, true, name);
    prevented = false;
    c.handlers[name]({ preventDefault() { prevented = true; } }, `${appPage}#/x`);
    assert.equal(prevented, false, `${name} own page`);
    prevented = false;
    c.handlers[name]({ preventDefault() { prevented = true; } }, 'javascript:alert(1)');
    assert.equal(prevented, true, `${name} javascript`);
  }
});

test('all permissions are denied', () => {
  let request; let check;
  links.denyPermissions({ setPermissionRequestHandler: (f) => { request = f; }, setPermissionCheckHandler: (f) => { check = f; } });
  let granted = 'unset';
  request({}, 'media', (v) => { granted = v; });
  assert.equal(granted, false);
  assert.equal(check({}, 'notifications'), false);
});

test('copying to the clipboard is allowed from the app page only; reading it and everything else stay denied', () => {
  let request; let check;
  const appPage = require('url').pathToFileURL('/app/app/renderer/index.html').href;
  links.denyPermissions({ setPermissionRequestHandler: (f) => { request = f; }, setPermissionCheckHandler: (f) => { check = f; } }, { appPageUrl: appPage });
  const asked = (permission, requestingUrl) => { let granted; request({}, permission, (v) => { granted = v; }, { requestingUrl }); return granted; };
  assert.equal(asked('clipboard-sanitized-write', `${appPage}#/settings`), true, 'the app page may copy');
  assert.equal(check({}, 'clipboard-sanitized-write', 'file:///', { requestingUrl: appPage }), true);
  assert.equal(asked('clipboard-sanitized-write', 'https://example.com/'), false, 'a web page may not');
  assert.equal(asked('clipboard-sanitized-write', 'file:///tmp/other.html'), false, 'another local page may not');
  assert.equal(asked('clipboard-read', appPage), false, 'reading the clipboard stays denied');
  for (const permission of ['media', 'geolocation', 'notifications', 'midi', 'openExternal', 'fullscreen']) {
    assert.equal(asked(permission, appPage), false, permission);
    assert.equal(check({}, permission, 'file:///', { requestingUrl: appPage }), false, permission);
  }
  // Falls back to the address of the page when the request carries no details.
  let viaContents; request({ getURL: () => appPage }, 'clipboard-sanitized-write', (v) => { viaContents = v; });
  assert.equal(viaContents, true);
});

test('installGuards hands the app page to the permission rules, so copying works in the real window', () => {
  let handlers = {};
  const session = { defaultSession: { setPermissionRequestHandler: (f) => { handlers.request = f; }, setPermissionCheckHandler: (f) => { handlers.check = f; } } };
  const { appPageUrl } = links.installGuards({ app: { on() {} }, session, shell: {}, dialog: {}, BrowserWindow: { fromWebContents: () => null }, root: '/app' });
  let granted; handlers.request({}, 'clipboard-sanitized-write', (v) => { granted = v; }, { requestingUrl: appPageUrl });
  assert.equal(granted, true);
});

test('installGuards covers every web contents created later and denies permissions', () => {
  const listeners = {}; let denied = false;
  const session = { defaultSession: { setPermissionRequestHandler() { denied = true; }, setPermissionCheckHandler() {} } };
  links.installGuards({ app: { on: (n, f) => { listeners[n] = f; } }, session, shell: {}, dialog: {}, BrowserWindow: { fromWebContents: () => null }, root: '/app' });
  assert.ok(denied);
  const c1 = fakeContents(); const c2 = fakeContents();
  listeners['web-contents-created']({}, c1); listeners['web-contents-created']({}, c2);
  for (const c of [c1, c2]) { assert.equal(typeof c.open, 'function'); assert.ok(c.handlers['will-navigate'] && c.handlers['will-redirect']); }
});
