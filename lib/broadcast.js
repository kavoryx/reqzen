// Saved items are shared by every window of the same workspace (step S71): when one window saves or removes an environment,
// variable, saved request, library entry or confirmation, the others are told to read them again. Drafts and tabs stay per window.
const SAVED = /^(env:(save|delete|hide|unhide|orderSave|overrideSave|overrideReset)|variables:(save|delete)|customRequests:(save|delete)|library:(save|import)|confirmations:save)$/;

function shouldBroadcast(channel, result) {
  return SAVED.test(channel) && !(result && typeof result === 'object' && result.ok === false);
}

/** Wraps `ipc.handle` so a successful save tells the other windows. The window that made the change is not told.
 *  A handler that answers at once still answers at once; only a handler that returns a promise is waited for. */
function installBroadcast(ipc, getWindows) {
  const handle = ipc.handle.bind(ipc);
  const tell = (channel, event, result) => {
    if (!shouldBroadcast(channel, result)) return;
    try {
      for (const win of getWindows()) {
        if (win.isDestroyed() || (event && win.webContents === event.sender)) continue;
        win.webContents.send('workspace:changed');
      }
    } catch { /* a window that is closing is not told */ }
  };
  ipc.handle = (channel, fn) => handle(channel, (event, ...args) => {
    const result = fn(event, ...args);
    if (result && typeof result.then === 'function') return result.then((value) => { tell(channel, event, value); return value; });
    tell(channel, event, result);
    return result;
  });
}

module.exports = { shouldBroadcast, installBroadcast, SAVED };
