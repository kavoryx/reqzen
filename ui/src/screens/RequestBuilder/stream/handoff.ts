// A small bridge between the GraphQL builder and the Streams dialog (step S64): the builder offers "Subscribe in Streams" for a subscription,
// and the app opens the dialog with that document filled in. Nothing is sent by handing it over; the dialog still waits for Connect.
import { useSyncExternalStore } from 'react';

export interface SubscriptionDraft { query: string; variables: string; operationName: string }

let enabled = false;
const enabledListeners = new Set<() => void>();
let requested: ((draft: SubscriptionDraft) => void) | null = null;

export function setStreamsAvailable(value: boolean): void {
  if (enabled === value) return;
  enabled = value;
  enabledListeners.forEach((listener) => listener());
}
export function useStreamsAvailable(): boolean {
  return useSyncExternalStore((listener) => { enabledListeners.add(listener); return () => { enabledListeners.delete(listener); }; }, () => enabled, () => false);
}
/** The app listens here and opens the dialog. Returns the way to stop listening. */
export function onSubscriptionRequest(handler: (draft: SubscriptionDraft) => void): () => void {
  requested = handler;
  return () => { if (requested === handler) requested = null; };
}
export function requestSubscription(draft: SubscriptionDraft): boolean {
  if (!requested) return false;
  requested(draft);
  return true;
}
