// Finds the projects of a folder off the main thread, so a large parent folder never freezes the window or the menus.
const { parentPort, workerData } = require('worker_threads');
const projectFinder = require('./projectFinder');

if (parentPort) {
  try {
    parentPort.postMessage({ type: 'done', found: projectFinder.findProjects(workerData.folder, workerData.rules, workerData.options) });
  } catch (error) {
    parentPort.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'The projects could not be found.' });
  }
}
