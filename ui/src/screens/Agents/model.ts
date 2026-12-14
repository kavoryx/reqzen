// Types and small pure helpers for the Agents screen (step S43). The main process holds every rule; this only shows and asks.
export interface AgentProfile { id: string; name: string; scopes: Record<string, 'read' | 'write'>; environments: string[] | null; maxSteps: number; ratePerMin: number; expiresAt: number }
export interface AgentSession { sessionId: string; profileId: string; openedAt: number; actions: number; callsLastMinute: number }
export interface AgentAction {
  actionId: string; sessionId: string; profileId: string; profileName: string; status: 'pending' | 'running' | 'done' | 'failed' | 'rejected' | 'expired';
  createdAt: number; expiresAt: number; decidedAt: number | null; operationId: string; environment: { environmentId: string; name: string; production: boolean };
  preview: { method: string; url: string; headers: Record<string, string>; body: unknown; bound?: unknown[] } | null; digest: string;
  risk: { write?: boolean; destructive?: boolean; production?: boolean; incompleteContract?: boolean; administration?: string }; requiresEnvironmentName: boolean;
  result: { status: number | null; ok: boolean; note: string; body: string } | null;
}
export interface AuditEntry { seq: number; at: number; type: string; event?: string; tool?: string; outcome?: string; code?: string; profileId?: string; operationId?: string; actionId?: string }
export interface AuditVerification { ok: boolean; entries: number; brokenAt?: number; reason?: string; warnings: string[] }
export interface AgentsStatus { ok?: boolean; enabled: boolean; listening: boolean; url: string; profiles: AgentProfile[]; sessions: AgentSession[]; pending: number; audit: AuditVerification }
export interface ServiceChoice { id: string; name: string }
export interface EnvironmentChoice { environmentId: string; name: string; production: boolean }

export const agentStrings = {
  title: 'Agents',
  detail: 'Let an assistant search your APIs. It can only ask; you approve everything here.',
  tabs: { approvals: 'Approvals', profiles: 'Profiles', audit: 'Audit log' },
  noApprovals: 'Nothing is waiting. When an assistant asks to run an API, it appears here with the exact request.',
  noProfiles: 'No profiles yet. A profile says what one assistant may see and do. The default is read-only and non-production.',
  noAudit: 'Nothing has been recorded yet.',
  approve: 'Approve and run', reject: 'Reject', typeName: (name: string) => `Type ${name} to confirm`,
  startSession: 'Start session', endSession: 'End session', copy: 'Copy', download: 'Download audit log',
  chainOk: 'The audit log is intact.', chainBroken: (at: number) => `The audit log was changed after it was written (entry ${at}).`,
  sessionNote: 'This secret works until you end the session or quit Reqzen.',
};

export function describeScopes(profile: AgentProfile, services: ServiceChoice[]): string {
  const name = (id: string) => (id === '*' ? 'All services' : services.find((s) => s.id === id)?.name || id);
  const parts = Object.entries(profile.scopes).map(([id, scope]) => `${name(id)}: ${scope === 'write' ? 'read and write' : 'read only'}`);
  return parts.join(' · ');
}

export function describeEnvironments(profile: AgentProfile, environments: EnvironmentChoice[]): string {
  if (profile.environments === null) return 'Non-production environments';
  if (profile.environments.length === 0) return 'No environment';
  return profile.environments.map((id) => environments.find((e) => e.environmentId === id)?.name || id).join(', ');
}

export function describeExpiry(expiresAt: number, now: number): string {
  const ms = expiresAt - now;
  if (ms <= 0) return 'Expired';
  const minutes = Math.round(ms / 60000);
  if (minutes < 60) return `Ends in ${minutes} min`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `Ends in ${hours} h` : `Ends in ${Math.round(hours / 24)} days`;
}

export function riskChips(action: Pick<AgentAction, 'risk' | 'environment'>): string[] {
  const chips: string[] = [];
  if (action.risk.destructive) chips.push('Destructive');
  else if (action.risk.write) chips.push('Changes data');
  else chips.push('Read only');
  if (action.environment.production || action.risk.production) chips.push('Production');
  if (action.risk.incompleteContract) chips.push('Incomplete contract');
  if (action.risk.administration) chips.push('Access or infrastructure');
  return chips;
}

/** The approve button stays off until the environment name is typed, when the main process asked for it. */
export function canApprove(action: Pick<AgentAction, 'status' | 'requiresEnvironmentName' | 'environment'>, typed: string): boolean {
  if (action.status !== 'pending') return false;
  return !action.requiresEnvironmentName || typed === action.environment.name;
}

export const shortDigest = (digest: string) => (digest.length > 12 ? `${digest.slice(0, 8)}…${digest.slice(-4)}` : digest);
export const formatTime = (at: number) => { try { return new Date(at).toLocaleTimeString(); } catch { return ''; } };
