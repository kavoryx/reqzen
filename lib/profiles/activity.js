// Counts the work that is still running (requests, open streams, scans), so a profile switch can be refused while any
// of it is in flight: switching restarts the app, and that would cut the work off.
function createActivity() {
  const probes = new Map();
  const counters = new Map();
  return {
    /** Registers a function that reports how many items of a kind are running now. */
    watch(kind, probe) { probes.set(kind, probe); },
    /** Runs `fn` and counts it as running until it settles. */
    async track(kind, fn) {
      counters.set(kind, (counters.get(kind) || 0) + 1);
      try { return await fn(); } finally { counters.set(kind, counters.get(kind) - 1); }
    },
    /** What is running, by kind; kinds with nothing running are left out. */
    snapshot() {
      const out = {};
      for (const [kind, probe] of probes) { let n = 0; try { n = Number(probe()) || 0; } catch { n = 0; } if (n > 0) out[kind] = n; }
      for (const [kind, n] of counters) if (n > 0) out[kind] = (out[kind] || 0) + n;
      return out;
    },
    count() { return Object.values(this.snapshot()).reduce((a, b) => a + b, 0); },
  };
}
module.exports = { createActivity };
