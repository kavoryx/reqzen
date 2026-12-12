// One definition of how every Reqzen window is locked down (step S52). The main window and the Settings window both
// use it, so a second window can never be created with weaker settings than the first.
const path = require('path');

function hardenedWebPreferences(root) {
  return {
    preload: path.join(root, 'preload.js'),
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
  };
}

/** True when the web preferences are exactly as strict as required. Used by tests and by a startup self-check. */
function isHardened(webPreferences) {
  return !!webPreferences
    && webPreferences.contextIsolation === true
    && webPreferences.nodeIntegration === false
    && webPreferences.sandbox === true
    && typeof webPreferences.preload === 'string'
    && webPreferences.webSecurity !== false
    && !webPreferences.nodeIntegrationInWorker
    && !webPreferences.nodeIntegrationInSubFrames
    && !webPreferences.enableRemoteModule;
}

module.exports = { hardenedWebPreferences, isHardened };
