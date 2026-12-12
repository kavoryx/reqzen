// Switching profile from the page: save the open requests, ask, and let the app restart. Used by the title-bar menu and the panel.
import { api } from '../api/client';
import { confirmAction } from '../components/ConfirmDialog/index.tsx';
import { record, errorMessage } from '../bridge';
import { parseProfiles, switchRequest, PROFILES_CHANGED, type ProfileInfo, type ProfileState } from './model.ts';

/** Asks the app to save the open tabs now: the page's own "page is going away" handler does exactly that. */
export function flushSession(): void { window.dispatchEvent(new Event('pagehide')); }

export const announceProfilesChanged = (): void => { window.dispatchEvent(new Event(PROFILES_CHANGED)); };

export async function loadProfiles(): Promise<ProfileState | null> {
  try { return parseProfiles(await api.listProfiles()); } catch { return null; }
}

/** Returns a short message to show (empty when the app is restarting), or null when the user cancelled. */
export async function switchTo(state: ProfileState, target: ProfileInfo): Promise<string | null> {
  if (target.id === state.active) return null;
  if (!(await confirmAction(switchRequest(state.activeName, target.name)))) return null;
  flushSession();
  try {
    const result = record(await api.switchProfile({ id: target.id }));
    if (result.ok !== true) return String(result.problem || 'The profile could not be switched.');
    return result.restarting === true ? '' : `Now using ${target.name}. It opens the next time Reqzen starts.`;
  } catch (caught) { return errorMessage(caught); }
}
