// The one confirmation dialog (step S51). It states what will happen, where and in which environment, puts Cancel in
// focus so Enter is always safe, and orders its buttons the way the platform does. `confirmAction()` asks from anywhere
// (it replaces window.confirm); <ConfirmDialog> is for flows that keep their own state, such as a deletion in progress.
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Button } from '../Button.tsx';
import { Dialog } from '../Dialog.tsx';
import { currentPlatform } from '../../lib/platform.ts';
import { buttonOrder, confirmFacts, confirmVariant, defaultButton, type ConfirmRequest } from './model.ts';

export type { ConfirmRequest } from './model.ts';

export function ConfirmDialog({ request, onConfirm, onCancel, busy = false, confirmDisabled = false, children }: {
  request: ConfirmRequest;
  onConfirm: () => void;
  onCancel: () => void;
  busy?: boolean;
  /** For confirmations that need more, such as typing the environment name. */
  confirmDisabled?: boolean;
  children?: ReactNode;
}) {
  const tone = request.tone ?? 'caution';
  const platform = currentPlatform();
  const autofocus = defaultButton(tone);
  const buttons = {
    cancel: <Button key="cancel" type="button" data-autofocus={autofocus === 'cancel' ? '' : undefined} onClick={onCancel}>{request.cancelLabel || 'Cancel'}</Button>,
    confirm: <Button key="confirm" type="button" variant={confirmVariant(tone)} disabled={busy || confirmDisabled} onClick={onConfirm}>{request.confirmLabel}</Button>,
  };
  return (
    <Dialog title={request.title} detail={request.consequence} variant="sheet" tone={tone} className="confirm-dialog" onClose={() => { if (!busy) onCancel(); }}>
      {tone === 'production' && <div className="confirm-production" role="note"><span className="prod-badge">PROD</span><span>This is a production environment. It changes real data.</span></div>}
      <dl className="confirm-facts">
        {confirmFacts(request).map((fact) => <div key={fact.label}><dt>{fact.label}</dt><dd>{fact.value}</dd></div>)}
      </dl>
      {children}
      <div className="dialog-actions confirm-actions">{buttonOrder(platform).map((name) => buttons[name])}</div>
    </Dialog>
  );
}

// ---- Asking from anywhere: confirmAction(request) resolves to true or false, and <ConfirmHost/> (rendered once by App) shows it.
type Pending = { request: ConfirmRequest; resolve: (answer: boolean) => void };
let show: ((pending: Pending) => void) | null = null;

/** Ask the user to confirm. Resolves false if there is no host, so nothing risky ever proceeds without an answer. */
export function confirmAction(request: ConfirmRequest): Promise<boolean> {
  return new Promise((resolve) => {
    if (!show) { resolve(false); return; }
    show({ request, resolve });
  });
}

export function ConfirmHost() {
  const [queue, setQueue] = useState<Pending[]>([]);
  useEffect(() => {
    show = (pending) => setQueue((items) => [...items, pending]);
    return () => { show = null; };
  }, []);
  const current = queue[0];
  if (!current) return null;
  const answer = (value: boolean) => { current.resolve(value); setQueue((items) => items.slice(1)); };
  return <ConfirmDialog key={queue.length} request={current.request} onConfirm={() => answer(true)} onCancel={() => answer(false)} />;
}
