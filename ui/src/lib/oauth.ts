import type { OAuthSettings, TokenType } from '../types/workspace.ts';

export type OAuthDraft = {
  name: string;
  flow: OAuthSettings['flow'];
  authorizeUrl: string;
  tokenUrl: string;
  deviceUrl: string;
  clientId: string;
  clientSecret: string;
  clientAuth: 'body' | 'basic';
  scopes: string;
  environmentIds: string[];
};

export const flowLabels: Record<OAuthSettings['flow'], string> = {
  code: 'Browser sign-in (authorization code with PKCE)',
  device: 'Device code',
  client_credentials: 'Client credentials',
};

export function emptyOAuthDraft(): OAuthDraft {
  return { name: '', flow: 'code', authorizeUrl: '', tokenUrl: '', deviceUrl: '', clientId: '', clientSecret: '', clientAuth: 'body', scopes: '', environmentIds: [] };
}

export function draftFromToken(token: TokenType): OAuthDraft {
  const oauth = token.oauth;
  if (!oauth) return { ...emptyOAuthDraft(), name: token.name };
  return { name: token.name, flow: oauth.flow, authorizeUrl: oauth.authorizeUrl, tokenUrl: oauth.tokenUrl, deviceUrl: oauth.deviceUrl, clientId: oauth.clientId, clientSecret: '', clientAuth: oauth.clientAuth, scopes: oauth.scopes.join(' '), environmentIds: token.environmentIds ?? [] };
}

function validUrl(value: string): boolean {
  try { const url = new URL(value.trim()); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.hash; } catch { return false; }
}

/** What is still missing, in plain words. An empty list means the form can be saved. */
export function oauthProblems(draft: OAuthDraft, hasSavedSecret: boolean): string[] {
  const problems: string[] = [];
  if (!draft.name.trim()) problems.push('Name the sign-in.');
  if (draft.flow === 'code' && !validUrl(draft.authorizeUrl)) problems.push('Enter the authorise address (http or https).');
  if (draft.flow === 'device' && !validUrl(draft.deviceUrl)) problems.push('Enter the device address (http or https).');
  if (!validUrl(draft.tokenUrl)) problems.push('Enter the token address (http or https).');
  if (!draft.clientId.trim()) problems.push('Enter the client ID.');
  if (draft.flow === 'client_credentials' && !draft.clientSecret && !hasSavedSecret) problems.push('Client credentials need a client secret.');
  return problems;
}

/** The first plain-http address that is not on this computer, when a secret or client-credentials sign-in would use it. */
export function insecureOAuthAddress(token: TokenType, willSendSecret = true): string {
  const oauth = token.oauth;
  if (!oauth || !willSendSecret) return '';
  if (!oauth.hasClientSecret && oauth.flow !== 'client_credentials') return '';
  for (const value of [oauth.authorizeUrl, oauth.tokenUrl, oauth.deviceUrl]) {
    if (!value) continue;
    try {
      const url = new URL(value);
      if (url.protocol === 'http:' && !/^(localhost|127\.|\[::1\]$)/.test(url.hostname)) return value;
    } catch { /* ignored */ }
  }
  return '';
}

export function describeOAuth(token: TokenType): string {
  const oauth = token.oauth;
  if (!oauth) return 'OAuth 2';
  return `OAuth 2 · ${oauth.flow === 'code' ? 'Browser sign-in' : oauth.flow === 'device' ? 'Device code' : 'Client credentials'}${oauth.scopes.length ? ` · ${oauth.scopes.join(' ')}` : ''}`;
}

export type OAuthPromptEvent =
  | { kind: 'redirect'; tokenTypeId: string; environmentId: string; redirectUri: string; authorizeHost: string }
  | { kind: 'device'; tokenTypeId: string; environmentId: string; userCode: string; verificationUri: string; verificationUriComplete: string; expiresInSeconds: number }
  | { kind: 'done'; tokenTypeId: string; environmentId: string };

/** Reads a prompt sent by the main process; anything unexpected is ignored. */
export function readPrompt(value: unknown): OAuthPromptEvent | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const base = { tokenTypeId: String(v.tokenTypeId || ''), environmentId: String(v.environmentId || '') };
  if (v.kind === 'redirect' && typeof v.redirectUri === 'string') return { kind: 'redirect', ...base, redirectUri: v.redirectUri, authorizeHost: String(v.authorizeHost || '') };
  if (v.kind === 'device' && typeof v.userCode === 'string') return { kind: 'device', ...base, userCode: v.userCode, verificationUri: String(v.verificationUri || ''), verificationUriComplete: String(v.verificationUriComplete || ''), expiresInSeconds: Number(v.expiresInSeconds) || 0 };
  if (v.kind === 'done') return { kind: 'done', ...base };
  return null;
}
