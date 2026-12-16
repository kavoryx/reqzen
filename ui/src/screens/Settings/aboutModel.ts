// Pure wording for Settings > About and the update panel (step S68). No React and no calls to the main process.
export type UpdateStatus = { configured: boolean; canVerify: boolean; channel: 'stable' | 'beta'; lastCheck: string; currentVersion: string; history: { version: string; installedAt: string }[] };
export type UpdateCheck = { ok: boolean; status?: 'none' | 'available' | 'staged' | 'no-installer'; reason?: string; majorChange?: boolean; release?: { version: string; date: string; notes: string } | null; problem?: string; code?: string };

/** What the update panel says after a check. A problem is always a sentence, never a code. */
export function checkMessage(r: UpdateCheck): string {
  if (!r.ok) return r.problem || 'The update check did not work.';
  if (r.status === 'available' && r.release) return r.majorChange ? `Version ${r.release.version} is a major update. It is only installed after you confirm.` : `Version ${r.release.version} is available.`;
  return r.reason || 'You have the latest version.';
}

/** Whether Install is offered, and what its button says. */
export function installOffer(r: UpdateCheck | null): { show: boolean; label: string; needsConfirm: boolean } {
  if (!r || !r.ok || r.status !== 'available' || !r.release) return { show: false, label: '', needsConfirm: false };
  return { show: true, label: r.majorChange ? `Install ${r.release.version} (major update)` : `Install ${r.release.version}`, needsConfirm: r.majorChange === true };
}

/** The line under the panel title: whether updates can work in this build. */
export function updatesSummary(s: UpdateStatus | null): string {
  if (!s) return 'Loading...';
  if (!s.configured) return 'Updates are not set up in this build. Install new versions from the download page.';
  if (!s.canVerify) return 'This build has no release key, so updates cannot be verified and are not installed.';
  return s.lastCheck ? `Last checked ${new Date(s.lastCheck).toLocaleString()}.` : 'Updates are checked only when you ask.';
}

/** Rollback is offered when something was installed before, or the feed may still list an older version. */
export const canRollback = (s: UpdateStatus | null): boolean => Boolean(s && s.configured && s.canVerify);
