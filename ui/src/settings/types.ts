import type { SettingsSection } from '../types/ui.ts';

export interface SettingEntry {
  id: string;            // 'privacy.remember-last-execution'
  section: SettingsSection;
  label: string;
  description: string;   // text shown under the label in search results
  keywords: string[];    // synonyms: 'history', 'restore', 'last response'
  anchor: string;        // value of data-setting-id on the control wrapper (equal to id)
  advanced?: boolean;
}
