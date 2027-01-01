// Appearance preferences: light, dark or the system setting, and a colour palette. Stored on this computer.
const fs = require('fs');
const storage = require('./storage');
const path = require('path');

const MODES = ['system', 'light', 'dark'];
const PALETTES = ['blue', 'teal', 'violet', 'amber', 'graphite', 'system'];
// Density (step S48): how tall controls and rows are. Comfortable is the default.
const DENSITIES = ['comfortable', 'compact'];
const SHORTCUTS = {
  command: 'Mod+K',
  settings: 'Mod+,',
  find: 'Mod+F',
  snapshot: 'Mod+O',
  newRequest: 'Mod+N',
  send: 'Mod+Enter',
};
const SEARCH_INSTRUCTIONS = [
  'Prioritize the requested action and its matching HTTP method.',
  'Distinguish collection requests ("all" or "list") from single-resource requests ("one", "single", or "by ID").',
  'Match the requested entity and API version to the operation path.',
  '',
  'Equivalent entity names (optional; one comma-separated or =-separated group per line):',
].join('\n');
const SEARCH_DEFAULTS = {
  instructions: SEARCH_INSTRUCTIONS,
};
const SETTINGS_SECTIONS = [
  'appearance', 'shortcuts', 'api-search', 'contracts', 'environments',
  'tokens', 'variables', 'ai', 'scan-rules', 'documentation', 'privacy',
];
const DEFAULTS = {
  mode: 'system',
  palette: 'blue',
  density: 'comfortable',
  wrapText: false,
  columnWidths: null,
  textScale: 100,
  shortcuts: { ...SHORTCUTS },
  acceptAllIncompleteContracts: false,
  acceptedIncompleteServices: [],
  showHeaderParameters: false,
  useAccessTokenByDefault: true,
  notifyWhenDone: true,
  restoreLastSession: true,
  apiSearch: { ...SEARCH_DEFAULTS },
  requestHistory: {
    mode: 'local',
    retentionDays: 30,
    maxEntries: 2000,
    restoreLastExecution: true,
  },
  sidebar: {
    favouritesCollapsed: false,
    recentCollapsed: false,
  },
  graphqlGuards: { depth: 8, fields: 200, aliases: 20 },
  // How many requests can be open as tabs (2 to 50).
  maxOpenTabs: 20,
  // How a scan picks its rules: 'automatic' applies every rule that fits each project; 'chosen' only the rules chosen in Settings.
  scanMode: 'automatic',
  rescanMode: 'keep',
  settingsOrder: [...SETTINGS_SECTIONS],
};
const COLUMNS = 5;
const MIN_WIDTH = 60;
const MAX_WIDTH = 1200;

/** Column widths in pixels for the API list, or null when they are not all valid. */
function validWidths(raw) {
  if (!Array.isArray(raw) || raw.length !== COLUMNS) return null;
  const ok = raw.every((w) => Number.isInteger(w) && w >= MIN_WIDTH && w <= MAX_WIDTH);
  return ok ? raw.slice() : null;
}

function validShortcut(raw, fallback) {
  if (typeof raw !== 'string') return fallback;
  const value = raw.trim();
  if (!/^(?:(?:Mod|Ctrl|Meta|Alt|Shift)\+)*(?:[A-Za-z0-9]|,|Enter)$/.test(value)) return fallback;
  const keys = value.split('+');
  if (keys.length === 0 || new Set(keys.slice(0, -1)).size !== keys.length - 1) return fallback;
  return value;
}

function sanitizeShortcuts(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  return Object.fromEntries(Object.entries(SHORTCUTS).map(([action, fallback]) =>
    [action, validShortcut(data[action], fallback)]));
}

function sanitizeSearch(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  if (typeof data.instructions === 'string') {
    return { instructions: data.instructions.slice(0, 6000) };
  }
  const legacyGroups = Array.isArray(data.entityGroups)
    ? [...new Set(data.entityGroups.filter((value) => typeof value === 'string')
      .map((value) => value.trim()).filter(Boolean))].slice(0, 50)
    : [];
  return {
    instructions: legacyGroups.length
      ? `${SEARCH_INSTRUCTIONS}\n${legacyGroups.join('\n')}`.slice(0, 6000)
      : SEARCH_DEFAULTS.instructions,
  };
}

function sanitizeSettingsOrder(raw) {
  if (!Array.isArray(raw) || raw.length !== SETTINGS_SECTIONS.length) return [...SETTINGS_SECTIONS];
  const values = raw.filter((value) => typeof value === 'string');
  return values.length === SETTINGS_SECTIONS.length
    && new Set(values).size === SETTINGS_SECTIONS.length
    && values.every((value) => SETTINGS_SECTIONS.includes(value))
    ? values.slice()
    : [...SETTINGS_SECTIONS];
}

function sanitizeRequestHistory(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  return {
    mode: data.mode === 'session' ? 'session' : DEFAULTS.requestHistory.mode,
    retentionDays: Number.isInteger(data.retentionDays) && data.retentionDays >= 1 && data.retentionDays <= 3650
      ? data.retentionDays
      : DEFAULTS.requestHistory.retentionDays,
    maxEntries: Number.isInteger(data.maxEntries) && data.maxEntries >= 10 && data.maxEntries <= 2000
      ? data.maxEntries
      : DEFAULTS.requestHistory.maxEntries,
    restoreLastExecution: typeof data.restoreLastExecution === 'boolean'
      ? data.restoreLastExecution
      : DEFAULTS.requestHistory.restoreLastExecution,
  };
}

function sanitizeSidebar(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  return {
    favouritesCollapsed: data.favouritesCollapsed === true,
    recentCollapsed: data.recentCollapsed === true,
  };
}

/** GraphQL cost-guard thresholds: positive whole numbers, otherwise the default. */
function sanitizeGraphqlGuards(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const key of Object.keys(DEFAULTS.graphqlGuards)) {
    out[key] = Number.isInteger(data[key]) && data[key] > 0 && data[key] <= 100000 ? data[key] : DEFAULTS.graphqlGuards[key];
  }
  return out;
}

/** Keeps only known values; anything else falls back to the default. */
function sanitize(raw) {
  const data = raw && typeof raw === 'object' ? raw : {};
  return {
    mode: MODES.includes(data.mode) ? data.mode : DEFAULTS.mode,
    palette: PALETTES.includes(data.palette) ? data.palette : DEFAULTS.palette,
    density: DENSITIES.includes(data.density) ? data.density : DEFAULTS.density,
    wrapText: data.wrapText === true,
    columnWidths: validWidths(data.columnWidths),
    textScale: Number.isInteger(data.textScale) && data.textScale >= 80 && data.textScale <= 150 && data.textScale % 10 === 0 ? data.textScale : DEFAULTS.textScale,
    shortcuts: sanitizeShortcuts(data.shortcuts),
    acceptAllIncompleteContracts: data.acceptAllIncompleteContracts === true,
    acceptedIncompleteServices: Array.isArray(data.acceptedIncompleteServices)
      ? [...new Set(data.acceptedIncompleteServices.filter((value) => typeof value === 'string' && value.trim()).map((value) => value.trim()))].slice(0, 1000)
      : [],
    showHeaderParameters: data.showHeaderParameters === true,
    useAccessTokenByDefault: typeof data.useAccessTokenByDefault === 'boolean'
      ? data.useAccessTokenByDefault
      : DEFAULTS.useAccessTokenByDefault,
    notifyWhenDone: data.notifyWhenDone !== false,
    restoreLastSession: data.restoreLastSession !== false,
    apiSearch: sanitizeSearch(data.apiSearch),
    requestHistory: sanitizeRequestHistory(data.requestHistory),
    sidebar: sanitizeSidebar(data.sidebar),
    graphqlGuards: sanitizeGraphqlGuards(data.graphqlGuards),
    scanMode: data.scanMode === 'chosen' ? 'chosen' : 'automatic',
    rescanMode: data.rescanMode === 'replace' ? 'replace' : 'keep',
    maxOpenTabs: Number.isInteger(data.maxOpenTabs) && data.maxOpenTabs >= 2 && data.maxOpenTabs <= 50 ? data.maxOpenTabs : DEFAULTS.maxOpenTabs,
    settingsOrder: sanitizeSettingsOrder(data.settingsOrder),
  };
}

function load(file) {
  try {
    return sanitize(storage.readJson(file));
  } catch {
    return { ...DEFAULTS };
  }
}

function save(file, prefs) {
  const clean = sanitize(prefs);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  storage.writeJson(file, clean);
  return clean;
}

module.exports = { sanitize, load, save, MODES, PALETTES, DENSITIES, SHORTCUTS, SEARCH_INSTRUCTIONS, SEARCH_DEFAULTS, SETTINGS_SECTIONS, DEFAULTS, validWidths, sanitizeShortcuts, sanitizeSearch, sanitizeSettingsOrder, sanitizeRequestHistory, sanitizeSidebar, sanitizeGraphqlGuards };
