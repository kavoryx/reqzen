// The wording of the confirmations that more than one place asks (step S51). Each says what, where and which environment.
import type { ConfirmRequest } from '../components/ConfirmDialog/model.ts';

export const insecureTokenRequest = (url: string | undefined): ConfirmRequest => ({
  title: 'Send this token request over HTTP?',
  what: 'A token request that carries authentication',
  where: url || 'The token address',
  consequence: 'The credentials travel unencrypted and can be read on the network. Continue only if you trust this exact address.',
  confirmLabel: 'Send over HTTP',
  tone: 'caution',
});

export const insecureRequest = (url: string, environment?: string): ConfirmRequest => ({
  title: 'Send this request over HTTP?',
  what: 'A request that carries credentials or sensitive data',
  where: url,
  ...(environment ? { environment } : {}),
  consequence: 'The credentials travel unencrypted and can be read on the network. Continue only if you trust this exact environment.',
  confirmLabel: 'Send over HTTP',
  tone: 'caution',
});

export const discardGuidance = (): ConfirmRequest => ({
  title: 'Discard changes to the API search guidance?',
  what: 'Your unsaved edits to the API search guidance',
  where: 'This computer; they have not been saved',
  consequence: 'The text returns to the last saved version. This cannot be undone.',
  confirmLabel: 'Discard changes',
  tone: 'destructive',
});
