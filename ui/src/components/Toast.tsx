import type { Notice } from '../types/ui.ts';
import { Icon } from './Icon/index.tsx';

export function Toast({ notice, closing, onPause, onDismiss, onWhy }: {
  notice: Notice;
  closing: boolean;
  onPause: (paused: boolean) => void;
  onDismiss: () => void;
  /** Opens help about this message; offered on errors. */
  onWhy?: (message: string) => void;
}) {
  return (
    <div className={`toast toast-${notice.severity} ${closing ? 'toast-closing' : ''}`} role={notice.severity === 'error' ? 'alert' : 'status'} onMouseEnter={() => onPause(true)} onMouseLeave={() => onPause(false)} onFocus={() => onPause(true)} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) onPause(false); }}>
      <span className="toast-icon" aria-hidden="true"><Icon name={notice.severity === 'success' ? 'check-circle' : notice.severity === 'error' ? 'alert-circle' : 'info'} /></span>
      <span className="toast-message">{notice.message}</span>
      {notice.severity === 'error' && onWhy && <button type="button" className="toast-action" onClick={() => { onWhy(notice.message); onDismiss(); }}>Why?</button>}
      {notice.action && <button type="button" className="toast-action" onClick={() => { notice.action?.run(); onDismiss(); }}>{notice.action.label}</button>}
      <button type="button" onClick={onDismiss} aria-label="Dismiss notification"><Icon name="close" /></button>
    </div>
  );
}
