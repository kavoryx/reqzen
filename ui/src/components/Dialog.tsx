// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import { useEffect, useId, useRef, useState } from 'react';
import { Icon } from './Icon/index.tsx';
import type { ReactNode } from 'react';

const MIN_WIDTH = 320;
const MIN_HEIGHT = 180;
const WINDOW_MARGIN = 48;
/** Sizes the user chose, kept while the app runs so reopening a dialog does not undo the resize. */
const remembered = new Map<string, { width: number; height: number }>();
const fit = (width: number, height: number) => ({
  width: Math.round(Math.min(Math.max(width, MIN_WIDTH), Math.max(MIN_WIDTH, window.innerWidth - WINDOW_MARGIN))),
  height: Math.round(Math.min(Math.max(height, MIN_HEIGHT), Math.max(MIN_HEIGHT, window.innerHeight - WINDOW_MARGIN))),
});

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
  const resizable = variant !== 'sheet';
  const [size, setSize] = useState<{ width: number; height: number } | null>(() => {
    if (!resizable) return null;
    const rememberedSize = remembered.get(title);
    return rememberedSize ? fit(rememberedSize.width, rememberedSize.height) : null;
  });
  const drag = useRef<{ x: number; y: number; width: number; height: number } | null>(null);
  const apply = (next: { width: number; height: number } | null) => {
    setSize(next);
    if (next) remembered.set(title, next); else remembered.delete(title);
  };
  // The dialog is centred, so it grows on both sides: moving the corner by d changes the size by 2d and the corner follows the pointer.
  const startResize = (event: React.PointerEvent<HTMLButtonElement>) => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { x: event.clientX, y: event.clientY, width: dialog.offsetWidth, height: dialog.offsetHeight };
  };
  const moveResize = (event: React.PointerEvent<HTMLButtonElement>) => {
    const start = drag.current;
    if (start) apply(fit(start.width + 2 * (event.clientX - start.x), start.height + 2 * (event.clientY - start.y)));
  };
  const keyResize = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    const dialog = dialogRef.current;
    const step = event.shiftKey ? 96 : 24;
    const delta: Record<string, [number, number]> = { ArrowRight: [step, 0], ArrowLeft: [-step, 0], ArrowDown: [0, step], ArrowUp: [0, -step] };
    if (event.key === 'Home' || (event.key === 'Escape' && size !== null)) { event.preventDefault(); event.stopPropagation(); apply(null); return; }
    const change = delta[event.key];
    if (!dialog || !change) return;
    event.preventDefault();
    apply(fit(dialog.offsetWidth + change[0], dialog.offsetHeight + change[1]));
  };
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
        style={size ? { width: size.width, height: size.height, maxWidth: `calc(100vw - ${WINDOW_MARGIN}px)`, maxHeight: `calc(100vh - ${WINDOW_MARGIN}px)` } : undefined}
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
        {resizable && (
          <div className="dialog-resize-rail">
            <button
              type="button"
              className="dialog-resizer"
              aria-label="Resize dialog"
              title="Drag to resize. With this focused: arrow keys resize, Shift makes bigger steps, Home resets. Double-click resets."
              onPointerDown={startResize}
              onPointerMove={moveResize}
              onPointerUp={() => { drag.current = null; }}
              onPointerCancel={() => { drag.current = null; }}
              onDoubleClick={() => apply(null)}
              onKeyDown={keyResize}
            />
          </div>
        )}
      </section>
    </div>
  );
}
