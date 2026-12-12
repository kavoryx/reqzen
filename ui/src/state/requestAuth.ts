// The authentication chosen for the requests you send in this session (step S66): Basic, Digest, an API key, or AWS Signature V4.
// Credentials are kept in memory only. They are added in the main process when the request is sent, and never saved.
import { useSyncExternalStore } from 'react';

export type AuthKind = 'none' | 'basic' | 'digest' | 'apikey' | 'sigv4';

export interface RequestAuth {
  kind: AuthKind;
  username: string;
  password: string;
  placement: 'header' | 'query' | 'cookie';
  name: string;
  value: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string;
  region: string;
  service: string;
}

export const EMPTY_AUTH: RequestAuth = {
  kind: 'none', username: '', password: '', placement: 'header', name: 'X-API-Key', value: '', accessKeyId: '', secretAccessKey: '', sessionToken: '', region: '', service: '',
};

export const authLabels: Record<AuthKind, string> = { none: 'None', basic: 'Basic', digest: 'Digest', apikey: 'API key', sigv4: 'AWS Signature V4' };

let current: RequestAuth = EMPTY_AUTH;
const listeners = new Set<() => void>();

export function getRequestAuth(): RequestAuth { return current; }

export function setRequestAuth(patch: Partial<RequestAuth>): void {
  current = { ...current, ...patch };
  listeners.forEach((listener) => listener());
}

export function useRequestAuth(): RequestAuth {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, getRequestAuth);
}

/** The setting the main process reads, or null when no such authentication is chosen. */
export function signingFor(auth: RequestAuth = current): Record<string, string> | null {
  switch (auth.kind) {
    case 'basic': case 'digest': return { type: auth.kind, username: auth.username, password: auth.password };
    case 'apikey': return { type: 'apikey', placement: auth.placement, name: auth.name, value: auth.value };
    case 'sigv4': return { type: 'sigv4', accessKeyId: auth.accessKeyId, secretAccessKey: auth.secretAccessKey, ...(auth.sessionToken ? { sessionToken: auth.sessionToken } : {}), region: auth.region, service: auth.service };
    default: return null;
  }
}

/** What is still missing, in plain words. */
export function authProblems(auth: RequestAuth): string[] {
  const problems: string[] = [];
  if (auth.kind === 'basic' || auth.kind === 'digest') {
    if (!auth.username.trim()) problems.push('Enter a user name.');
    if (auth.kind === 'basic' && auth.username.includes(':')) problems.push('A Basic user name cannot contain a colon.');
  }
  if (auth.kind === 'apikey') {
    if (!auth.name.trim()) problems.push('Enter the name of the key.');
    if (!auth.value) problems.push('Enter the key.');
  }
  if (auth.kind === 'sigv4') {
    if (!auth.accessKeyId.trim()) problems.push('Enter the access key ID.');
    if (!auth.secretAccessKey) problems.push('Enter the secret access key.');
    if (!auth.region.trim()) problems.push('Enter the region.');
    if (!auth.service.trim()) problems.push('Enter the service name.');
  }
  return problems;
}

/** The lines the cURL preview shows for this authentication. Values are never shown. */
export function curlLines(auth: RequestAuth): string[] {
  switch (auth.kind) {
    case 'basic': return ["  -u '<USER>:<PASSWORD>'"];
    case 'digest': return ["  --digest -u '<USER>:<PASSWORD>'"];
    case 'apikey': return auth.placement === 'header' ? [`  -H '${auth.name || 'X-API-Key'}: <KEY>'`] : auth.placement === 'cookie' ? [`  -b '${auth.name || 'apikey'}=<KEY>'`] : [];
    case 'sigv4': return [`  --aws-sigv4 'aws:amz:${auth.region || '<REGION>'}:${auth.service || '<SERVICE>'}' --user '<ACCESS_KEY_ID>:<SECRET_ACCESS_KEY>'`];
    default: return [];
  }
}
