// Token state for the context bar (S19). The token value itself is never returned or logged from here.
import type { TokenType } from '../types/workspace.ts';

export type TokenStateKind = 'none' | 'ready' | 'expiring' | 'expired';
export interface TokenState { kind: TokenStateKind; label: string; detail: string; minutes?: number }

export const EXPIRING_SOON_MS = 5 * 60 * 1000;

/** The `exp` claim of a JWT in milliseconds, or undefined. The signature is not checked; this is for display only. */
export function jwtExpiry(token: string): number | undefined {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return undefined;
  try {
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const json = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4));
    const payload = JSON.parse(json) as { exp?: unknown };
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 0 ? Math.round(payload.exp * 1000) : undefined;
  } catch {
    return undefined;
  }
}

/** The known expiry (from the token response) or the JWT claim; undefined when neither is available. */
export function resolveExpiry(token: string, known?: number): number | undefined {
  return known ?? jwtExpiry(token);
}

function minutesText(ms: number): string {
  const minutes = Math.max(0, Math.ceil(ms / 60000));
  if (minutes >= 120) return `${Math.floor(minutes / 60)} h`;
  return `${minutes} min`;
}

export function describeToken(input: { token: string; expiresAt?: number; now?: number }): TokenState {
  const now = input.now ?? Date.now();
  if (!input.token) return { kind: 'none', label: 'Access token', detail: 'No access token for this environment.' };
  const expiresAt = resolveExpiry(input.token, input.expiresAt);
  if (expiresAt === undefined) return { kind: 'ready', label: 'Access token ready', detail: 'Expiry unknown.' };
  const left = expiresAt - now;
  if (left <= 0) return { kind: 'expired', label: 'Expired', detail: 'The access token has expired. Generate a new one.' };
  if (left <= EXPIRING_SOON_MS) return { kind: 'expiring', label: `Expiring · ${minutesText(left)}`, detail: `Expires in ${minutesText(left)}.`, minutes: Math.ceil(left / 60000) };
  return { kind: 'ready', label: `Ready · ${minutesText(left)}`, detail: `Expires in ${minutesText(left)}.`, minutes: Math.ceil(left / 60000) };
}

/** True when the token type is bound to some environments and the active one is not among them. Empty binding means all. */
export function bindingMismatch(type: Pick<TokenType, 'environmentIds'> | undefined, environmentId: string): boolean {
  const ids = type?.environmentIds ?? [];
  return ids.length > 0 && environmentId !== '' && !ids.includes(environmentId);
}

export const bindingKey = (typeId: string, environmentId: string) => `${typeId}|${environmentId}`;

export function bindingLabel(type: Pick<TokenType, 'environmentIds'> | undefined, names: Record<string, string>): string {
  const ids = type?.environmentIds ?? [];
  return ids.length === 0 ? 'All environments' : ids.map((id) => names[id] || 'Removed environment').join(', ');
}
