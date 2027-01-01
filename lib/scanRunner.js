// Runs a scan in a worker thread with memory limits, a wall-clock budget and cancellation. Terminating the worker is the
// safety net for anything a pattern heuristic missed.

const path = require('path');
const { Worker } = require('worker_threads');

const DEFAULT_BUDGET_MS = 120000;
const DEFAULT_HEAP_MB = 1024;

function failure(code, message) { return Object.assign(new Error(message), { code }); }

/**
 * @param {{sources: object[], rules: object, budgetMs?: number, maxHeapMb?: number, onProgress?: Function, signal?: AbortSignal, workerFile?: string}} options
 * @returns {Promise<{text: string, report: object}>} rejects with code 'timeout' | 'cancelled' | 'scan-failed' | 'out-of-memory'
 */
function runScan({ sources, rules, graphqlRules, graphqlAuto, scanMode, budgetMs = DEFAULT_BUDGET_MS, maxHeapMb = DEFAULT_HEAP_MB, onProgress, signal, workerFile = path.join(__dirname, 'scanWorker.js') } = {}) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) { reject(failure('cancelled', 'The scan was cancelled.')); return; }
    const started = Date.now();
    const worker = new Worker(workerFile, { workerData: { sources, rules, graphqlRules, graphqlAuto, scanMode }, resourceLimits: { maxOldGenerationSizeMb: maxHeapMb } });
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer); clearInterval(ticker);
      if (signal) signal.removeEventListener('abort', onAbort);
      void worker.terminate();
      fn(value);
    };
    const timer = setTimeout(() => finish(reject, failure('timeout', 'The scan took too long and was stopped.')), budgetMs);
    const ticker = setInterval(() => { if (onProgress) onProgress({ phase: 'running', elapsedMs: Date.now() - started }); }, 500);
    ticker.unref();
    const onAbort = () => finish(reject, failure('cancelled', 'The scan was cancelled.'));
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    worker.on('message', (m) => {
      if (m && m.type === 'done') finish(resolve, m.built);
      else finish(reject, failure('scan-failed', (m && m.message) || 'The scan failed.'));
    });
    worker.on('error', (error) => finish(reject, failure(error && error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'out-of-memory' : 'scan-failed', error && error.code === 'ERR_WORKER_OUT_OF_MEMORY' ? 'The scan used too much memory and was stopped.' : (error && error.message) || 'The scan failed.')));
    worker.on('exit', (code) => { if (!settled) finish(reject, failure('scan-failed', `The scan stopped unexpectedly (${code}).`)); });
  });
}

module.exports = { runScan, DEFAULT_BUDGET_MS, DEFAULT_HEAP_MB };
