// Runs the project finder in a worker thread with a time budget. If a worker cannot be started the finder runs in place,
// so the list always appears; the worker only keeps the app responsive while a large folder is read.
const path = require('path');
const { Worker } = require('worker_threads');
const projectFinder = require('./projectFinder');

const DEFAULT_BUDGET_MS = 120000;

function findProjectsOffThread(folder, rules, options, { budgetMs = DEFAULT_BUDGET_MS, workerFile = path.join(__dirname, 'findWorker.js') } = {}) {
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker(workerFile, { workerData: { folder, rules, options }, resourceLimits: { maxOldGenerationSizeMb: 1024 } });
    } catch {
      try { resolve(projectFinder.findProjects(folder, rules, options)); } catch (error) { reject(error); }
      return;
    }
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, Object.assign(new Error('Finding the projects took too long and was stopped. Choose a smaller folder.'), { code: 'timeout' })), budgetMs);
    worker.on('message', (m) => (m && m.type === 'done' ? finish(resolve, m.found) : finish(reject, new Error((m && m.message) || 'The projects could not be found.'))));
    worker.on('error', (error) => finish(reject, error));
    worker.on('exit', (code) => { if (!settled) finish(reject, new Error(`Finding the projects stopped unexpectedly (${code}).`)); });
  });
}

module.exports = { findProjectsOffThread, DEFAULT_BUDGET_MS };
