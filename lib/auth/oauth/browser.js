'use strict';

// Opens the provider's sign-in page in the user's own browser, after showing the full address and asking first.
// In an automated test profile (REQZEN_USER_DATA set together with REQZEN_OAUTH_TEST_BROWSER=1) there is no browser:
// the page is "visited" by a plain request that follows the redirect back to the app's loopback address.

function createBrowserOpener({ shell, dialog, getParent = () => undefined, env = process.env }) {
  return async function openExternal(value) {
    let url;
    try { url = new URL(String(value)); } catch { throw new Error('The sign-in address is not valid.'); }
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) throw new Error('The sign-in address is not allowed.');
    if (env.REQZEN_USER_DATA && env.REQZEN_OAUTH_TEST_BROWSER === '1') {
      const first = await fetch(url.href, { redirect: 'manual' });
      const location = first.headers.get('location');
      if (location) await fetch(location).catch(() => undefined);
      return;
    }
    const answer = await dialog.showMessageBox(getParent() || undefined, {
      type: 'question', buttons: ['Open', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Sign in',
      message: 'Open the sign-in page in your browser?',
      detail: `What: The provider's sign-in page\nWhere: Your browser, outside Reqzen\nAddress: ${url.origin}${url.pathname}\nAfter you approve, the browser returns to this computer only (127.0.0.1).`,
      noLink: true,
    });
    if (answer.response !== 0) { const error = new Error('The sign-in was cancelled.'); error.cancelled = true; throw error; }
    await shell.openExternal(url.href);
  };
}

module.exports = { createBrowserOpener };
