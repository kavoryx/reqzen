'use strict';
// Opt-in, local-only activation counters (step S42, doc 09 section 3.3 rule 9). Off until the user turns them on in Settings > Privacy.
// Stores only: when counting was switched on, which first steps happened (a time each), and how the user started. No names, paths,
// addresses or content. The data never leaves this computer; the user can see it, copy it and clear it.
const storage = require('../storage');

const EVENTS = ['scan', 'environment', 'call', 'save', 'ask'];
const PATHS = ['sample', 'scan', 'open', 'github', 'ask', 'drop'];

const empty = () => ({ enabled: false, enabledAt: null, path: null, steps: {} });

function sanitize(value) {
  const out = empty();
  if (!value || typeof value !== 'object') return out;
  out.enabled = value.enabled === true;
  out.enabledAt = out.enabled && Number.isFinite(value.enabledAt) ? value.enabledAt : null;
  out.path = PATHS.includes(value.path) ? value.path : null;
  const steps = value.steps && typeof value.steps === 'object' ? value.steps : {};
  for (const name of EVENTS) if (Number.isFinite(steps[name])) out.steps[name] = steps[name];
  return out;
}

function createCounters({ file, now = () => Date.now() }) {
  const read = () => {
    const path = typeof file === 'function' ? file() : file;
    if (!path) return empty();
    try { return sanitize(storage.readJson(path)); } catch { return empty(); }
  };
  const write = (data) => {
    const path = typeof file === 'function' ? file() : file;
    if (!path) return;
    storage.writeJson(path, data, { pretty: true, backups: false });
  };
  // What the page shows and exports: raw first-time stamps plus the two durations, all in whole seconds.
  const view = (data) => {
    const since = (name) => (data.enabledAt !== null && Number.isFinite(data.steps[name]) ? Math.max(0, Math.round((data.steps[name] - data.enabledAt) / 1000)) : null);
    return { enabled: data.enabled, enabledAt: data.enabledAt === null ? null : new Date(data.enabledAt).toISOString(), path: data.path, secondsToFirstCall: since('call'), secondsToFirstAiMessage: since('ask'), steps: Object.fromEntries(Object.entries(data.steps).map(([k, v]) => [k, new Date(v).toISOString()])) };
  };
  return {
    get: () => view(read()),
    setEnabled(enabled) {
      const data = read();
      if (enabled === true && !data.enabled) { write({ ...empty(), enabled: true, enabledAt: now() }); } else if (enabled !== true) { write(empty()); }
      return view(read());
    },
    /** Records the first time each step happens, and the first way the user started. Does nothing when counting is off. */
    record(event, startedWith) {
      const data = read();
      if (!data.enabled) return view(data);
      let changed = false;
      if (EVENTS.includes(event) && !Number.isFinite(data.steps[event])) { data.steps[event] = now(); changed = true; }
      if (data.path === null && PATHS.includes(startedWith)) { data.path = startedWith; changed = true; }
      if (changed) write(data);
      return view(data);
    },
    clear() { write(empty()); return view(empty()); },
  };
}

module.exports = { createCounters, EVENTS, PATHS, sanitize };
