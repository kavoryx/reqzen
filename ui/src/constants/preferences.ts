// Constants moved out of App.tsx (step S04). Code is unchanged; only `export` and imports were added.
import type { Preferences, SettingsSection } from '../types/ui.ts';
import { DEFAULT_SEARCH_INSTRUCTIONS } from '../apiSearch.mjs';

export const defaultSettingsOrder: SettingsSection[] = [
  'appearance', 'shortcuts', 'api-search', 'contracts', 'environments',
  'tokens', 'variables', 'ai', 'scan-rules', 'documentation', 'privacy',
];

export const defaultPreferences: Preferences = {
  mode: 'system',
  palette: 'blue',
  density: 'comfortable',
  wrapText: false,
  columnWidths: null,
  textScale: 100,
  shortcuts: {
    command: 'Mod+K',
    settings: 'Mod+,',
    find: 'Mod+F',
    snapshot: 'Mod+O',
    newRequest: 'Mod+N',
    send: 'Mod+Enter',
  },
  acceptAllIncompleteContracts: false,
  acceptedIncompleteServices: [],
  showHeaderParameters: false,
  useAccessTokenByDefault: true,
  notifyWhenDone: true,
  restoreLastSession: true,
  apiSearch: {
    instructions: DEFAULT_SEARCH_INSTRUCTIONS,
  },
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
  maxOpenTabs: 20,
  scanMode: 'automatic',
  rescanMode: 'keep',
  settingsOrder: [...defaultSettingsOrder],
};
