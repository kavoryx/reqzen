// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import { useEffect, useId, useRef } from 'react';
import { Icon } from './Icon/index.tsx';
import type { ReactNode } from 'react';

export function Dialog({
  title,
  detail,
  children,
  onClose,
  className = '',
  variant = 'dialog',
  tone,
}: {
  title: string;
  detail?: string;
  children: ReactNode;
  onClose: () => void;
  className?: string;
  /** 'sheet' is a confirmation that hangs from the title bar on macOS; elsewhere it is an ordinary centred dialog. */
  variant?: 'dialog' | 'sheet';
  tone?: 'caution' | 'destructive' | 'production';
}) {
  const dialogRef = useRef<HTMLElement>(null);
  const titleId = useId();
  useEffect(() => {
    // The control that had focus before the dialog opened gets it back when the dialog closes.
    const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
    // Focus goes to the control that marks itself as the safe start (data-autofocus), else the first control.
    const dialog = dialogRef.current;
    const first = dialog?.querySelector<HTMLElement>('[data-autofocus]:not([disabled])')
      ?? dialog?.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])');
    first?.focus();
    return () => { if (opener && opener.isConnected) opener.focus(); };
  }, []);
  return (
    <div className={`dialog-scrim ${variant === 'sheet' ? 'dialog-scrim-sheet' : ''}`} role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section
        ref={dialogRef}
        className={`dialog ${variant === 'sheet' ? 'dialog-sheet' : ''} ${tone ? `dialog-${tone}` : ''} ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation();
            onClose();
          } else if (event.key === 'Tab') {
            const items = dialogRef.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
            if (!items?.length) return;
            const firstItem = items[0];
            const lastItem = items[items.length - 1];
            if (event.shiftKey && document.activeElement === firstItem) {
              event.preventDefault();
              lastItem.focus();
            } else if (!event.shiftKey && document.activeElement === lastItem) {
              event.preventDefault();
              firstItem.focus();
            }
          }
        }}
      >
        <header className="dialog-header">
          <div>
            <h2 id={titleId}>{title}</h2>
            {detail && <p>{detail}</p>}
          </div>
          <button className="icon-button no-drag" type="button" onClick={onClose} aria-label="Close dialog"><Icon name="close" /></button>
        </header>
        {children}
      </section>
    </div>
  );
}
