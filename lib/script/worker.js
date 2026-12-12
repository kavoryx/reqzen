'use strict';

// Runs inside a worker thread. Evaluates the script in a fresh context that has no Node or Electron objects, no timers,
// no eval and no dynamic import. Only strings cross between this file and the context.
const { parentPort, workerData } = require('node:worker_threads');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');
const { bootstrapSource, wrapUserSource } = require('./api');

const { source, inputJson, limits } = workerData;
const send = (message) => parentPort.postMessage(message);

// A context with an empty global: no process, require, Buffer, fetch, setTimeout. Code generation from strings is off.
const context = vm.createContext(Object.create(null), {
  name: 'reqzen-script',
  codeGeneration: { strings: false, wasm: false },
  microtaskMode: 'afterEvaluate',
});

let cpuUsed = 0;
// Only text may come back out of the context; anything else is a script trying something.
function evaluateText(code) {
  const value = evaluate(code);
  if (typeof value !== 'string') throw new Error('The script interfered with the sandbox.');
  return value;
}

function evaluate(code) {
  const remaining = limits.cpuMs - cpuUsed;
  if (remaining <= 0) throw new Error('The script used its time limit.');
  const started = performance.now();
  try {
    return vm.runInContext(code, context, { timeout: Math.max(1, Math.ceil(remaining)), displayErrors: false });
  } catch (error) {
    if (error && error.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') throw new Error(`The script ran longer than ${limits.cpuMs} ms and was stopped.`);
    throw error;
  } finally {
    cpuUsed += performance.now() - started;
  }
}

const replies = new Map();
parentPort.on('message', (message) => {
  if (message && message.type === 'sendResult' && typeof message.resultJson === 'string') {
    const resolve = replies.get(message.id);
    if (resolve) { replies.delete(message.id); resolve(message.resultJson); }
  }
});
const waitForReply = (id) => new Promise((resolve) => replies.set(id, resolve));

async function main() {
  try {
    evaluate(bootstrapSource(inputJson, limits));
    evaluate(wrapUserSource(source));
    for (let guard = 0; guard < 10000; guard += 1) {
      const pending = JSON.parse(evaluateText('__take()'));
      if (pending.length === 0) {
        const state = JSON.parse(evaluateText('__finish()'));
        if (state.done) { send({ type: 'done', resultJson: JSON.stringify(state) }); return; }
        // Nothing is waiting and the script is not finished: it can only be waiting on something that will never come.
        throw new Error('The script is waiting for something that never arrives.');
      }
      for (const item of pending) {
        send({ type: 'send', id: item.id, requestJson: item.request });
        const resultJson = await waitForReply(item.id);
        evaluate(`__deliver(${JSON.stringify(item.id)}, ${JSON.stringify(resultJson)})`);
      }
    }
    throw new Error('The script made too many requests.');
  } catch (error) {
    // A failure before or during the run is reported without running anything further.
    let state = null;
    try { const text = vm.runInContext('__finish()', context, { timeout: 50 }); state = typeof text === 'string' ? JSON.parse(text) : null; } catch { state = null; }
    send({ type: 'failed', message: String(error && error.message ? error.message : error).slice(0, 500), resultJson: state ? JSON.stringify(state) : '' });
  }
}

main();
