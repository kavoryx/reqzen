// Notifications, taskbar / dock progress and recent folders (step S54).
// Everything takes its Electron pieces as arguments, so the rules can be tested with fakes.
//
// Rules:
//  - A notification is shown only when no Reqzen window has focus, and only when the user has not turned it off.
//  - Notification text is fixed. It never contains a path, a name, an address, a token or a response: only what finished and how.
//  - Progress is shared: several tasks at once keep the bar up until the last one ends.

const KINDS = {
  scan: { done: 'Scan finished', failed: 'Scan did not finish' },
  flow: { done: 'Flow finished', failed: 'Flow did not finish' },
  run: { done: 'Request finished', failed: 'Request failed' },
};
const BODY = {
  done: 'Open Reqzen to see the result.',
  failed: 'Open Reqzen to see what happened.',
};

/** The text of a notification. Fixed strings only; unknown kinds give nothing. */
function notificationText(kind, ok) {
  const entry = KINDS[kind];
  if (!entry) return null;
  return { title: ok ? entry.done : entry.failed, body: ok ? BODY.done : BODY.failed };
}

/** True when a notification may be shown now. */
function shouldNotify({ enabled, supported, anyWindowFocused }) {
  return enabled === true && supported === true && anyWindowFocused === false;
}

function createNotifier({ Notification, getWindows, isEnabled, onClick }) {
  const supported = () => { try { return !!Notification && Notification.isSupported(); } catch { return false; } };
  const focused = () => getWindows().some((win) => { try { return !win.isDestroyed() && win.isFocused(); } catch { return false; } });
  return {
    /** @returns {boolean} whether a notification was shown */
    notify(kind, ok) {
      const text = notificationText(kind, ok);
      if (!text) return false;
      if (!shouldNotify({ enabled: isEnabled(), supported: supported(), anyWindowFocused: focused() })) return false;
      try {
        const note = new Notification({ title: text.title, body: text.body, silent: false });
        if (typeof note.on === 'function') note.on('click', () => { if (onClick) onClick(); });
        note.show();
        return true;
      } catch { return false; }
    },
  };
}

/** Dock / taskbar progress for every window. `fraction` 0 to 1, or null for "working, unknown length". */
function createProgress({ getWindows }) {
  const tasks = new Map();
  const apply = () => {
    let value = -1; // -1 removes the bar
    if (tasks.size > 0) {
      const known = [...tasks.values()].filter((f) => typeof f === 'number');
      value = known.length === tasks.size ? known.reduce((a, b) => a + b, 0) / known.length : 2; // 2 = indeterminate
    }
    for (const win of getWindows()) {
      try {
        if (win.isDestroyed()) continue;
        win.setProgressBar(value === 2 ? 2 : value, value === 2 ? { mode: 'indeterminate' } : undefined);
      } catch { /* a platform without progress, or a window that is going away */ }
    }
  };
  return {
    start(id, fraction = null) { tasks.set(String(id), typeof fraction === 'number' ? clamp(fraction) : null); apply(); },
    update(id, fraction) { if (tasks.has(String(id))) { tasks.set(String(id), typeof fraction === 'number' ? clamp(fraction) : null); apply(); } },
    finish(id) { tasks.delete(String(id)); apply(); },
    get active() { return tasks.size; },
  };
}
const clamp = (n) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/** Adds a folder to the system's recent list (dock menu on macOS, jump list on Windows). Only real, absolute folders. */
function createRecents({ app, fs }) {
  return {
    add(folder) {
      try {
        if (typeof folder !== 'string' || !folder || !require('path').isAbsolute(folder)) return false;
        if (!fs.statSync(folder).isDirectory()) return false;
        app.addRecentDocument(folder);
        return true;
      } catch { return false; }
    },
    clear() { try { app.clearRecentDocuments(); } catch { /* nothing to clear */ } },
  };
}

/** Wraps an async task so progress and the notification follow it, whatever the outcome. `okOf(result)` says whether it succeeded. */
async function track({ progress, notifier }, kind, id, task, okOf = (r) => !(r && r.ok === false)) {
  progress.start(id);
  try {
    const result = await task();
    notifier.notify(kind, okOf(result));
    return result;
  } catch (error) {
    notifier.notify(kind, false);
    throw error;
  } finally {
    progress.finish(id);
  }
}

const NOOP = {
  notifier: { notify: () => false },
  progress: { start() {}, update() {}, finish() {}, active: 0 },
  recents: { add: () => false, clear() {} },
};

module.exports = { notificationText, shouldNotify, createNotifier, createProgress, createRecents, track, NOOP, KINDS };
