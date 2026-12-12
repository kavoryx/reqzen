// Profiles (S74), page side: reading the list the app returns, and the short texts around switching.
import { arrayOf, record } from '../bridge';

export interface ProfileInfo { id: string; name: string; sensitive: boolean; created: number }
export interface ProfileState { active: string; activeName: string; sensitive: boolean; profiles: ProfileInfo[]; max: number; work: Record<string, number> }

export const PROFILES_CHANGED = 'reqzen:profiles-changed';

export function parseProfiles(value: unknown): ProfileState | null {
  const r = record(value);
  if (r.ok !== true) return null;
  const profiles = arrayOf<unknown>(r.profiles).map((p) => {
    const x = record(p);
    return { id: String(x.id || ''), name: String(x.name || ''), sensitive: x.sensitive === true, created: Number(x.created) || 0 };
  }).filter((p) => p.id && p.name);
  if (!profiles.length) return null;
  const work: Record<string, number> = {};
  for (const [kind, count] of Object.entries(record(r.work))) if (Number(count) > 0) work[kind] = Number(count);
  return { active: String(r.active || ''), activeName: String(r.activeName || ''), sensitive: r.sensitive === true, profiles, max: Number(r.max) || 8, work };
}

/** The title bar names the profile in use once there is more than one, so it is always clear whose data is on screen. */
export const showProfileChip = (state: ProfileState | null): boolean => !!state && state.profiles.length > 1;

export function workLine(work: Record<string, number>): string {
  const names: Record<string, string> = { requests: 'a request', streams: 'a stream', scans: 'a scan' };
  const parts = Object.keys(work).map((k) => names[k] || k);
  return parts.length ? `${parts.join(' and ')} still running` : '';
}

export function switchRequest(from: string, to: string) {
  return {
    title: `Switch to ${to}?`,
    what: `From the profile ${from} to the profile ${to}`,
    where: 'This computer',
    consequence: 'Reqzen restarts to open the other profile. Your open requests and unsent edits are saved first, and come back when you return to this profile.',
    confirmLabel: `Switch to ${to}`,
    tone: 'caution' as const,
  };
}

export function removeRequest(name: string) {
  return {
    title: `Remove ${name}?`,
    what: `The profile ${name} and everything in it: environments, variables, saved requests, history, cookies, secrets and AI settings`,
    where: 'This computer',
    consequence: 'All of it is deleted from this computer and cannot be brought back. Other profiles are not touched.',
    confirmLabel: `Remove ${name}`,
    tone: 'destructive' as const,
  };
}
