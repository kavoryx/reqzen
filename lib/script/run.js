'use strict';

// Runs one script in a worker thread and returns its result. The worker has a memory cap and is stopped if it takes too long.
// `sendFn(request)` is how a script's send() reaches the app's one guarded request path; it gets plain data and returns plain data.
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { readLimits } = require('./limits');

const WORKER_FILE = path.join(__dirname, 'worker.js');

/** Keeps only the shape the app expects from a script's result. */
function cleanResult(raw, limits) {
  const text = (value, max) => typeof value === 'string' ? value.slice(0, max) : '';
  const map = (value, maxEntries) => {
    const out = {};
    if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
    for (const [key, item] of Object.entries(value).slice(0, maxEntries)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) continue;
      out[key] = text(String(item), 2000);
    }
    return out;
  };
  const request = raw && raw.request && typeof raw.request === 'object' ? {
    url: text(raw.request.url, 8192),
    method: text(raw.request.method, 16),
    headers: map(raw.request.headers, 100),
    body: typeof raw.request.body === 'string' ? raw.request.body.slice(0, 1024 * 1024) : null,
  } : null;
  return {
    variables: map(raw && raw.variables, 100),
    request,
    logs: Array.isArray(raw && raw.logs) ? raw.logs.slice(0, limits.maxLogLines).map((line) => text(String(line), 2000)) : [],
    assertions: Array.isArray(raw && raw.assertions) ? raw.assertions.slice(0, limits.maxAssertions).map((a) => ({ ok: a && a.ok === true, message: text(a && a.message, 300) })) : [],
    skipped: raw && raw.skipped === true,
  };
}

/**
 * @param {{source: string, input: object, sendFn?: (request: object) => Promise<object>, limits?: object}} options
 * @returns {Promise<{ok: boolean, error?: string, variables: object, request: object|null, logs: string[], assertions: object[], skipped: boolean, sends: number, durationMs: number}>}
 */
function runScript({ source, input = {}, sendFn, limits: settings } = {}) {
  const limits = readLimits(settings);
  const started = Date.now();
  const empty = { variables: {}, request: null, logs: [], assertions: [], skipped: false };
  const fail = (message, partial = empty, sends = 0) => ({ ok: false, error: message, ...partial, sends, durationMs: Date.now() - started });
  if (typeof source !== 'string' || source.trim() === '') return Promise.resolve({ ok: true, ...empty, sends: 0, durationMs: 0 });
  if (source.length > limits.maxSourceChars) return Promise.resolve(fail(`A script can be at most ${limits.maxSourceChars} characters.`));
  let inputJson;
  try { inputJson = JSON.stringify(input); } catch { return Promise.resolve(fail('The script input could not be prepared.')); }
  if (inputJson.length > limits.maxInputChars) return Promise.resolve(fail('The data given to the script is too large.'));

  return new Promise((resolve) => {
    let settled = false;
    let sends = 0;
    let worker;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (worker) worker.terminate().catch(() => undefined);
      resolve(result);
    };
    const timer = setTimeout(() => finish(fail(`The script took longer than ${Math.round(limits.wallMs / 1000)} seconds and was stopped.`, empty, sends)), limits.wallMs);
    try {
      worker = new Worker(WORKER_FILE, {
        workerData: { source, inputJson, limits },
        env: {},
        argv: [],
        execArgv: [],
        stdout: true,
        stderr: true,
        resourceLimits: { maxOldGenerationSizeMb: limits.heapMb, maxYoungGenerationSizeMb: 8, stackSizeMb: 1 },
      });
    } catch (error) {
      finish(fail(`The script could not start: ${error instanceof Error ? error.message : 'unknown error'}`));
      return;
    }
    worker.on('message', async (message) => {
      if (settled || !message || typeof message !== 'object') return;
      if (message.type === 'send' && typeof message.requestJson === 'string' && Number.isInteger(message.id)) {
        sends += 1;
        let reply;
        if (!sendFn) reply = { error: 'send() is not available here.' };
        else if (sends > limits.maxSendCalls) reply = { error: `A script can send at most ${limits.maxSendCalls} requests.` };
        else {
          try { reply = await sendFn(JSON.parse(message.requestJson)); } catch (error) { reply = { error: error instanceof Error ? error.message : 'The request failed.' }; }
        }
        if (settled) return;
        let resultJson;
        try { resultJson = JSON.stringify(reply ?? null); } catch { resultJson = JSON.stringify({ error: 'The answer could not be passed to the script.' }); }
        if (resultJson.length > limits.maxOutputChars) resultJson = JSON.stringify({ error: 'The answer is too large to pass to a script.' });
        worker.postMessage({ type: 'sendResult', id: message.id, resultJson });
      } else if (message.type === 'done' || message.type === 'failed') {
        let state = {};
        const text = typeof message.resultJson === 'string' ? message.resultJson : '';
        if (text.length > limits.maxOutputChars) { finish(fail('The script produced too much output.', empty, sends)); return; }
        try { state = text ? JSON.parse(text) : {}; } catch { state = {}; }
        const cleaned = cleanResult(state, limits);
        if (message.type === 'failed' || (state && state.error)) finish(fail(String(message.message || state.error || 'The script failed.').slice(0, 500), cleaned, sends));
        else finish({ ok: true, ...cleaned, sends, durationMs: Date.now() - started });
      }
    });
    worker.on('error', (error) => {
      const oom = error && (error.code === 'ERR_WORKER_OUT_OF_MEMORY' || /out of memory/i.test(String(error.message)));
      finish(fail(oom ? `The script used more than ${limits.heapMb} MB of memory and was stopped.` : 'The script stopped unexpectedly.', empty, sends));
    });
    worker.on('exit', (code) => { if (!settled) finish(fail(code === 0 ? 'The script ended without a result.' : 'The script stopped unexpectedly.', empty, sends)); });
  });
}

module.exports = { runScript, cleanResult };
