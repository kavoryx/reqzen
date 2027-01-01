// Types moved out of App.tsx (step S04). Code is unchanged; only `export` and imports were added.

export type View = 'home' | 'catalog' | 'collections' | 'settings';

export type LibraryTab = 'collections' | 'favorites' | 'recent' | 'saved-requests' | 'hidden-apis';

export type SettingsSection = 'appearance' | 'shortcuts' | 'api-search' | 'contracts' | 'environments' | 'variables' | 'tokens' | 'ai' | 'documentation' | 'scan-rules' | 'rule-packs' | 'privacy' | 'data' | 'about';

export type Severity = 'success' | 'error' | 'info';

export interface Preferences {
  mode: 'system' | 'light' | 'dark';
  palette: 'blue' | 'teal' | 'violet' | 'amber' | 'graphite' | 'system';
  density: 'comfortable' | 'compact';
  wrapText: boolean;
  columnWidths: number[] | null;
  textScale: number;
  shortcuts: Record<ShortcutAction, string>;
  acceptAllIncompleteContracts: boolean;
  acceptedIncompleteServices: string[];
  showHeaderParameters: boolean;
  useAccessTokenByDefault: boolean;
  notifyWhenDone: boolean;
  restoreLastSession: boolean;
  apiSearch: {
    instructions: string;
  };
  requestHistory: {
    mode: 'local' | 'session';
    retentionDays: number;
    maxEntries: number;
    restoreLastExecution: boolean;
  };
  sidebar: {
    favouritesCollapsed: boolean;
    recentCollapsed: boolean;
  };
  graphqlGuards: { depth: number; fields: number; aliases: number };
  /** How many requests can be open as tabs (2 to 50). */
  maxOpenTabs: number;
  scanMode: 'automatic' | 'chosen';
  rescanMode: 'keep' | 'replace';
  settingsOrder: SettingsSection[];
}

export interface Notice {
  message: string;
  severity: Severity;
  /** An optional button on the notice, such as Undo. */
  action?: { label: string; run: () => void };
}

export type ShortcutAction = 'command' | 'settings' | 'find' | 'snapshot' | 'newRequest' | 'send';

export type OverflowPreviewState = { text: string; left: number; top: number; width: number } | null;

/** A command from the main-process registry (step S50): its label, shortcut text for this platform, and whether it is enabled. */
export interface RegistryCommand { id: string; label: string; accelerator: string; keys: string; enabled: boolean }
