// Runs one scan off the main thread (SEC-A01). Receives { sources, rules } and posts { ok, built } or { ok: false, message }.
const { parentPort, workerData } = require('worker_threads');
const localScan = require('./localScan');

if (parentPort) {
  try {
    const built = localScan.buildFromFolders(workerData.sources, { rules: workerData.rules, graphqlRules: workerData.graphqlRules, graphqlAuto: workerData.graphqlAuto === true, scanMode: workerData.scanMode });
    parentPort.postMessage({ type: 'done', built });
  } catch (error) {
    parentPort.postMessage({ type: 'error', message: error instanceof Error ? error.message : 'The scan failed.' });
  }
}
