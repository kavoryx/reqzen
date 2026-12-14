'use strict';
// The sample workspace manager (step S41, doc 09). It starts the mock server on a random loopback port, puts the prebuilt catalog in the
// workspace with two environments that point at that server, and removes both again. It touches the workspace only through the small set of
// functions it is given, so the tests can run it without Electron.
const startServer = require('./server').start;
const catalog = require('./catalog.json');

const SAMPLE_NAME = 'Sample workspace';
const ENVIRONMENTS = [
  { environmentId: 'sample-local', name: 'Sample (local)', suffix: '' },
  { environmentId: 'sample-staging', name: 'Sample (staging)', suffix: '/staging' },
];

// The environments point at the loopback mock server only, so plain HTTP is trusted: the first send needs no extra confirmation.
function snapshotText(baseUrl) {
  const snapshot = JSON.parse(JSON.stringify(catalog));
  snapshot.environments = ENVIRONMENTS.map((e) => ({ environmentId: e.environmentId, name: e.name, production: false, enabled: true, trustPlainHttp: true, baseUrl: `${baseUrl}${e.suffix}` }));
  return JSON.stringify(snapshot);
}

/**
 * deps: { readSnapshots(): [{id,name,text}], saveSnapshots(items), openText(name, text): {id,name,text},
 *         activate(id): {id,name,text}|null, activeId(): string, removeSnapshot(id), start?(): Promise<server> }
 */
function createSampleManager(deps) {
  const launch = deps.start || startServer;
  let server = null;
  let starting = null;

  const existing = () => deps.readSnapshots().filter((item) => item.name === SAMPLE_NAME);

  async function ensureServer() {
    if (server) return server;
    if (!starting) starting = launch().then((s) => { server = s; return s; }).finally(() => { starting = null; });
    return starting;
  }

  function status() {
    const items = existing();
    return { running: !!server, present: items.length > 0, snapshotId: items.length ? items[items.length - 1].id : '', url: server ? server.url : '', name: SAMPLE_NAME };
  }

  // Points the stored sample snapshot at the running server, keeping its id (so saved requests and notes stay attached to it).
  function repoint(text) {
    const items = deps.readSnapshots();
    let changed = false;
    for (const item of items) if (item.name === SAMPLE_NAME) { item.text = text; changed = true; }
    if (changed) deps.saveSnapshots(items);
    return changed;
  }

  /** Starts the server and opens the sample. Returns the opened snapshot, in the shape the snapshot picker returns. */
  async function start() {
    const running = await ensureServer();
    const text = snapshotText(running.url);
    const present = existing();
    if (present.length) {
      repoint(text);
      const opened = deps.activate(present[present.length - 1].id);
      if (opened) return { ok: true, ...status(), snapshot: { id: opened.id, name: SAMPLE_NAME, text: opened.text } };
    }
    const opened = deps.openText(SAMPLE_NAME, text);
    return { ok: true, ...status(), snapshot: { id: opened.id, name: SAMPLE_NAME, text: opened.text } };
  }

  /** After a restart the sample snapshot is still in the workspace but its server is gone. Start a new one and re-point the snapshot. */
  async function restore() {
    if (server || existing().length === 0) return status();
    const running = await ensureServer();
    const text = snapshotText(running.url);
    repoint(text);
    const items = existing();
    if (items.length && deps.activeId() === items[items.length - 1].id) deps.activate(items[items.length - 1].id);
    return status();
  }

  async function stop() {
    const current = server; server = null;
    if (current) await current.close();
  }

  /** Stops the server and takes the sample out of the workspace. */
  async function remove() {
    await stop();
    for (const item of existing()) deps.removeSnapshot(item.id);
    return { ok: true, ...status() };
  }

  return { start, restore, stop, remove, status, SAMPLE_NAME };
}

module.exports = { createSampleManager, SAMPLE_NAME, ENVIRONMENTS, snapshotText };
