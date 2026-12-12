// The timeout and retry choices for the requests you send in this session. Kept out of the page's own state so the builder's fields and the
// send code can both reach them without passing them through every screen.
import { useSyncExternalStore } from 'react';

export interface RequestPolicy {
  timeoutSeconds: number;
  retries: number;
  retryNonIdempotent: boolean;
}

export const DEFAULT_POLICY: RequestPolicy = { timeoutSeconds: 30, retries: 0, retryNonIdempotent: false };

let current: RequestPolicy = DEFAULT_POLICY;
const listeners = new Set<() => void>();

export function normalisePolicy(input: Partial<RequestPolicy>): RequestPolicy {
  const seconds = Number(input.timeoutSeconds);
  const retries = Number(input.retries);
  return {
    timeoutSeconds: Number.isFinite(seconds) ? Math.min(120, Math.max(1, Math.round(seconds))) : DEFAULT_POLICY.timeoutSeconds,
    retries: Number.isInteger(retries) ? Math.min(3, Math.max(0, retries)) : 0,
    retryNonIdempotent: input.retryNonIdempotent === true,
  };
}

export function getRequestPolicy(): RequestPolicy { return current; }

export function setRequestPolicy(next: Partial<RequestPolicy>): void {
  current = normalisePolicy({ ...current, ...next });
  listeners.forEach((listener) => listener());
}

export function useRequestPolicy(): RequestPolicy {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; }, getRequestPolicy);
}

/** The fields the main process reads from a request. Nothing is sent when the choices are the defaults. */
export function policyFields(policy: RequestPolicy = current): { timeoutMs?: number; retries?: number; retryNonIdempotent?: boolean } {
  return {
    ...(policy.timeoutSeconds !== DEFAULT_POLICY.timeoutSeconds ? { timeoutMs: policy.timeoutSeconds * 1000 } : {}),
    ...(policy.retries > 0 ? { retries: policy.retries } : {}),
    ...(policy.retries > 0 && policy.retryNonIdempotent ? { retryNonIdempotent: true } : {}),
  };
}
