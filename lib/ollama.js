// Calls the local Ollama model from the main process. Loopback only: the app never sends contract text to another host.
const http = require('http');
const redaction = require('./redaction');
const aiRedaction = require('./aiRedaction');

const DEFAULT_URL = 'http://127.0.0.1:11434';
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
let configured = { baseUrl: '', model: '' };

function configure(settings) {
  configured = {
    baseUrl: typeof settings?.baseUrl === 'string' ? settings.baseUrl.trim() : '',
    model: typeof settings?.model === 'string' ? settings.model.trim() : '',
  };
}

function baseUrl(override) {
  const given = override && typeof override.baseUrl === 'string' ? override.baseUrl.trim() : '';
  const u = new URL(given || configured.baseUrl || process.env.OLLAMA_BASE_URL || DEFAULT_URL);
  if (u.protocol !== 'http:' || !LOOPBACK.has(u.hostname)) {
    throw new Error('The local model must be on this computer (localhost).');
  }
  return u;
}

function model() {
  return configured.model || process.env.OLLAMA_CHAT_MODEL || 'qwen2.5:3b';
}

function request(method, path, body, timeoutMs, signal, settings) {
  return new Promise((resolve, reject) => {
    const base = baseUrl(settings);
    const payload = body === undefined ? null : JSON.stringify(body);
    const req = http.request(
      {
        hostname: base.hostname,
        port: base.port || 80,
        path,
        method,
        headers: payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {},
        timeout: timeoutMs,
        signal,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode < 200 || res.statusCode > 299) {
            // `status` and a short `detail` let the model probe tell "cannot chat" from "not running".
            reject(Object.assign(new Error(`The local model returned status ${res.statusCode}.`), { status: res.statusCode, detail: text.slice(0, 300) }));
          } else {
            resolve(text);
          }
        });
      },
    );
    req.on('timeout', () => req.destroy(new Error('The local model did not answer in time.')));
    req.on('error', () => reject(new Error('The local model is not running. Start Ollama and try again.')));
    if (payload) req.write(payload);
    req.end();
  });
}

/** Whether the model server answers, and which model is set. */
async function status() {
  try {
    const models = await listModels();
    const selected = model();
    return models.includes(selected)
      ? { available: true, model: selected, models }
      : { available: false, model: selected, models, reason: `The local model "${selected}" is not installed.` };
  } catch (e) {
    return { available: false, model: model(), reason: e instanceof Error ? e.message : 'unavailable' };
  }
}

async function listModels(settings) {
  const previous = configured;
  if (settings && typeof settings === 'object') configure(settings);
  try {
    const text = await request('GET', '/api/tags', undefined, 5000);
    const data = JSON.parse(text);
    return Array.isArray(data.models)
      ? [...new Set(data.models.map((item) => item && typeof item.name === 'string' ? item.name : '').filter(Boolean))].sort()
      : [];
  } finally {
    if (settings && typeof settings === 'object') configured = previous;
  }
}

/** One chat turn that must answer with JSON. Returns the model's text. */
async function chatJson(system, user, timeoutMs = 90000, signal) {
  aiRedaction.registerSensitiveValues({ system, user });
  const text = await request('POST', '/api/chat', {
    model: model(),
    stream: false,
    format: 'json',
    options: { temperature: 0 },
    messages: [{ role: 'system', content: redaction.redactForModel(system) }, { role: 'user', content: redaction.redactForModel(user) }],
  }, timeoutMs, signal);
  const data = JSON.parse(text);
  return data && data.message && typeof data.message.content === 'string' ? data.message.content : '';
}

/**
 * Embeddings for a few short texts with the named model, or the vectors as arrays of numbers.
 * Uses /api/embed, and /api/embeddings for older Ollama versions that do not have it.
 */
async function embed(texts, { model: name, baseUrl: url, timeoutMs = 20000, signal } = {}) {
  const input = (Array.isArray(texts) ? texts : [texts]).map((t) => redaction.redactForModel(String(t)));
  const settings = { baseUrl: url };
  const modelName = (typeof name === 'string' && name.trim()) || model();
  try {
    const data = JSON.parse(await request('POST', '/api/embed', { model: modelName, input }, timeoutMs, signal, settings));
    if (Array.isArray(data.embeddings)) return data.embeddings;
  } catch (error) {
    if (!(error && error.status === 404)) throw error;
  }
  const vectors = [];
  for (const prompt of input) {
    const data = JSON.parse(await request('POST', '/api/embeddings', { model: modelName, prompt }, timeoutMs, signal, settings));
    vectors.push(Array.isArray(data.embedding) ? data.embedding : []);
  }
  return vectors;
}

/** One chat turn with an explicit model and server, for probing candidates that are not saved yet. */
async function chatJsonWith({ model: name, baseUrl: url }, system, user, timeoutMs = 20000, signal) {
  const text = await request('POST', '/api/chat', {
    model: name, stream: false, format: 'json', options: { temperature: 0, num_predict: 32 },
    messages: [{ role: 'system', content: redaction.redactForModel(system) }, { role: 'user', content: redaction.redactForModel(user) }],
  }, timeoutMs, signal, { baseUrl: url });
  const data = JSON.parse(text);
  return data && data.message && typeof data.message.content === 'string' ? data.message.content : '';
}

module.exports = { configure, status, listModels, chatJson, chatJsonWith, embed, baseUrl, model };
