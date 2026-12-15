import type { SettingsSection } from '../types/ui.ts';

export const SETTINGS_SECTIONS: readonly SettingsSection[] = ['appearance', 'shortcuts', 'api-search', 'contracts', 'environments', 'variables', 'tokens', 'ai', 'documentation', 'scan-rules', 'rule-packs', 'privacy', 'data', 'about'];

/** A section id from a window address or a message, or 'appearance' when it is not one we know. */
export function asSettingsSection(value: unknown): SettingsSection {
  return SETTINGS_SECTIONS.includes(value as SettingsSection) ? (value as SettingsSection) : 'appearance';
}
