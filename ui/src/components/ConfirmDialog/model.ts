// What a confirmation says and how its buttons are arranged (step S51). Pure, so it is testable without a screen.
import type { Platform } from '../../bridge.ts';

/**
 * Every confirmation answers the same three questions before it asks: what will happen, where, and in which
 * environment. "Are you sure?" on its own is never enough.
 */
export interface ConfirmRequest {
  /** The question, for example "Remove this snapshot?". */
  title: string;
  /** What is affected: the thing itself, by name. */
  what: string;
  /** Where it happens: this computer, or the exact address a request goes to. */
  where?: string;
  /** Which environment, when one is involved. */
  environment?: string;
  /** What will happen, and whether it can be undone. */
  consequence: string;
  /** The action, as a verb phrase: "Remove snapshot", not "OK" or "Yes". */
  confirmLabel: string;
  cancelLabel?: string;
  /** caution: risky but reversible. destructive: removes something. production: changes or sends to a production environment. */
  tone?: 'caution' | 'destructive' | 'production';
}

export type ConfirmTone = NonNullable<ConfirmRequest['tone']>;

export interface ConfirmFact { label: string; value: string }

/** The facts shown above the buttons, in a fixed order, leaving out the ones that do not apply. */
export function confirmFacts(request: ConfirmRequest): ConfirmFact[] {
  const facts: ConfirmFact[] = [{ label: 'What', value: request.what }];
  if (request.where) facts.push({ label: 'Where', value: request.where });
  if (request.environment) facts.push({ label: 'Environment', value: request.environment });
  return facts;
}

/** Why a request is not a complete confirmation, or '' when it is. Used by tests and by the host in development. */
export function confirmProblem(request: ConfirmRequest): string {
  if (!request.title.trim().endsWith('?')) return 'The title must be a question.';
  if (!request.what.trim()) return 'Say what is affected.';
  if (!request.consequence.trim()) return 'Say what will happen.';
  if (/^(ok|yes|no|continue|confirm)$/i.test(request.confirmLabel.trim())) return 'Name the action on the button.';
  if (request.tone === 'production' && !request.environment) return 'A production confirmation names the environment.';
  return '';
}

/** The button order for a platform: macOS and Linux put Cancel before the action, Windows puts the action first. */
export function buttonOrder(platform: Platform): Array<'cancel' | 'confirm'> {
  return platform === 'win' ? ['confirm', 'cancel'] : ['cancel', 'confirm'];
}

/** The button that has focus when the dialog opens, so that Enter does the safe thing. It is always Cancel. */
export function defaultButton(_tone: ConfirmTone): 'cancel' {
  return 'cancel';
}

/** The look of the action button: only a plain caution gets the accent colour; removing and production use the danger colour. */
export function confirmVariant(tone: ConfirmTone): 'primary' | 'danger' {
  return tone === 'caution' ? 'primary' : 'danger';
}
