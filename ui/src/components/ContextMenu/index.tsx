import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent } from 'react';
import { nextIndex, opensMenu, place, reachable } from './model.ts';
import type { ContextMenuItem } from './model.ts';

export type { ContextMenuItem } from './model.ts';

interface OpenState { x: number; y: number; items: ContextMenuItem[]; returnTo: HTMLElement | null }

/**
 * Right-click, the Menu key and Shift+F10 open the same menu. Spread `bind(items)` on the target element.
 * Render `menu` once next to it.
 */
export function useContextMenu() {
  const [state, setState] = useState<OpenState | null>(null);
  const close = (restore = true) => {
    setState((current) => {
      if (restore) current?.returnTo?.focus?.();
      return null;
    });
  };
  const bind = (items: () => ContextMenuItem[]) => ({
    onContextMenu: (event: ReactMouseEvent<HTMLElement>) => {
      event.preventDefault();
      setState({ x: event.clientX, y: event.clientY, items: items(), returnTo: event.currentTarget });
    },
    onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => {
      if (!opensMenu(event)) return;
      event.preventDefault();
      const box = event.currentTarget.getBoundingClientRect();
      setState({ x: box.left + 16, y: box.bottom - 4, items: items(), returnTo: event.currentTarget });
    },
  });
  return { bind, menu: state ? <ContextMenu {...state} onClose={close} /> : null };
}

function ContextMenu({ x, y, items, onClose }: OpenState & { onClose: (restore?: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x, y });
  const [active, setActive] = useState(() => reachable(items)[0] ?? -1);

  useLayoutEffect(() => {
    const box = ref.current?.getBoundingClientRect();
    if (box) setPos(place({ x, y }, { width: box.width, height: box.height }, { width: window.innerWidth, height: window.innerHeight }));
  }, [x, y]);
  useEffect(() => { ref.current?.querySelector<HTMLElement>('[data-active="true"]')?.focus(); }, [active]);
  useEffect(() => {
    const away = (event: Event) => { if (!ref.current?.contains(event.target as Node)) onClose(false); };
    window.addEventListener('pointerdown', away, true);
    window.addEventListener('blur', () => onClose(false));
    window.addEventListener('resize', () => onClose(false));
    return () => window.removeEventListener('pointerdown', away, true);
  }, [onClose]);

  const choose = (item: ContextMenuItem) => { if (item.disabled) return; onClose(true); item.onSelect(); };
  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(true); return; }
    if (event.key === 'Tab') { onClose(false); return; }
    const next = nextIndex(items, active, event.key);
    if (next !== null) { event.preventDefault(); setActive(next); }
  };

  return (
    <div ref={ref} className="context-menu" role="menu" aria-label="Actions" style={{ left: pos.x, top: pos.y }} onKeyDown={onKeyDown}>
      {items.map((item, index) => (
        <div key={item.id} role="none">
          {item.separatorBefore && <hr className="context-menu-separator" />}
          <button
            type="button" role="menuitem" tabIndex={index === active ? 0 : -1} data-active={index === active}
            className={item.danger ? 'danger' : undefined} aria-disabled={item.disabled || undefined}
            onMouseEnter={() => { if (!item.disabled) setActive(index); }}
            onClick={() => choose(item)}
          >{item.label}</button>
        </div>
      ))}
    </div>
  );
}
