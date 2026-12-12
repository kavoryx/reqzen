/** Pure logic for the context menu, so keyboard behaviour can be tested without a browser. */
export interface ContextMenuItem {
  id: string;
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** Draw a separator line above this item. */
  separatorBefore?: boolean;
}

/** The enabled items, in order: these are the only ones the keyboard can reach. */
export function reachable(items: ContextMenuItem[]): number[] {
  return items.flatMap((item, index) => (item.disabled ? [] : [index]));
}

/** Next focused index for a key, wrapping at both ends and skipping disabled items. Returns null for other keys. */
export function nextIndex(items: ContextMenuItem[], current: number, key: string): number | null {
  const ok = reachable(items);
  if (!ok.length) return null;
  if (key === 'Home') return ok[0];
  if (key === 'End') return ok[ok.length - 1];
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return null;
  const at = ok.indexOf(current);
  if (at === -1) return key === 'ArrowDown' ? ok[0] : ok[ok.length - 1];
  return ok[(at + (key === 'ArrowDown' ? 1 : ok.length - 1)) % ok.length];
}

/** Whether a key press should open the menu on the focused item (the Menu key or Shift+F10). */
export function opensMenu(event: { key: string; shiftKey?: boolean }): boolean {
  return event.key === 'ContextMenu' || (event.key === 'F10' && !!event.shiftKey);
}

/** Keep the menu inside the window: flip toward the origin when it would overflow. */
export function place(point: { x: number; y: number }, size: { width: number; height: number }, viewport: { width: number; height: number }) {
  const margin = 4;
  const x = point.x + size.width + margin > viewport.width ? Math.max(margin, point.x - size.width) : point.x;
  const y = point.y + size.height + margin > viewport.height ? Math.max(margin, viewport.height - size.height - margin) : point.y;
  return { x, y };
}
