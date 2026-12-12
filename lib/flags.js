// Feature flags for work in progress. Release builds start with them off; development builds start with them on.
// `gate` is the plan step whose acceptance turns the default on.
const REGISTRY = {
  chat: { label: 'AI chat', defaultByBuild: { dev: true, release: true }, gate: 'S39' },
  mcp: { label: 'Agent access (MCP)', defaultByBuild: { dev: false, release: false }, gate: 'S45' },
  readiness: { label: 'Agent readiness', defaultByBuild: { dev: false, release: false }, gate: 'S46' },
  rulepacks: { label: 'Rule packs', defaultByBuild: { dev: false, release: false }, gate: 'S47' },
  settingswindow: { label: 'Settings in its own window (macOS)', defaultByBuild: { dev: false, release: false }, gate: 'S52' },
  plugins: { label: 'Plugins', defaultByBuild: { dev: true, release: false }, gate: 'S52' },
  scripting: { label: 'Request scripting', defaultByBuild: { dev: true, release: false }, gate: 'S47' },
  protocols: { label: 'More protocols (GraphQL, gRPC)', defaultByBuild: { dev: true, release: false }, gate: 'S31' },
};

/** @param {{build?: 'dev'|'release', overrides?: Record<string, boolean>}} options */
function createFlags({ build = 'release', overrides = {} } = {}) {
  const buildKey = build === 'dev' ? 'dev' : 'release';
  const state = { ...overrides };
  const known = (id) => Object.prototype.hasOwnProperty.call(REGISTRY, id);
  return {
    isEnabled(id) {
      if (!known(id)) return false;
      return typeof state[id] === 'boolean' ? state[id] : REGISTRY[id].defaultByBuild[buildKey];
    },
    set(id, value) {
      if (!known(id)) throw new Error(`Unknown flag ${id}.`);
      state[id] = value === true;
    },
    list() {
      return Object.entries(REGISTRY).map(([id, f]) => ({ id, label: f.label, gate: f.gate, enabled: this.isEnabled(id), default: f.defaultByBuild[buildKey] }));
    },
    /** Only known flags with boolean values, for saving. */
    overrides() { return Object.fromEntries(Object.entries(state).filter(([id, v]) => known(id) && typeof v === 'boolean')); },
  };
}

module.exports = { createFlags, REGISTRY };
