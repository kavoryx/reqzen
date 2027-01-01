// The open requests as tabs (steps S70 and S70b). Shown inside the request builder when more than one request is open.
//   - Tabs keep a readable width and the strip scrolls sideways; arrows appear only when tabs overflow.
//   - A tab can be dragged left or right to reorder it (pointer), or moved with Alt + Left / Alt + Right (keyboard).
//   - "All tabs" lists every open request with a search box, so any one can be jumped to or closed, and all of them closed.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { Icon } from '../Icon/index.tsx';
import type { CloseMode, Tab } from '../../state/tabs.ts';

/** Show the "All tabs" button from this many tabs on (it also shows whenever the strip overflows). */
export const ALL_TABS_FROM = 6;
/** The list gets a search box from this many tabs on. */
export const SEARCH_FROM = 8;
const DRAG_START_PX = 5;
const EDGE_PX = 36;
const SCROLL_STEP = 14;

export function TabBar({ tabs, activeId, onActivate, onClose, onMove, onCloseMany }: {
  tabs: Tab[];
  activeId: string;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  /** Move a tab to the position of another tab. */
  onMove: (id: string, targetId: string) => void;
  /** Close several tabs at once; the app asks first when some have unsent edits. */
  onCloseMany: (mode: CloseMode) => void;
}) {
  const scroller = useRef<HTMLDivElement | null>(null);
  const items = useRef(new Map<string, HTMLDivElement>());
  const labels = useRef(new Map<string, HTMLButtonElement>());
  const [overflow, setOverflow] = useState({ left: false, right: false });
  const [dragId, setDragId] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const drag = useRef({ id: '', startX: 0, x: 0, active: false, suppressClick: false });
  const latest = useRef({ tabs, onMove });
  latest.current = { tabs, onMove };

  const measure = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const left = el.scrollLeft > 1;
    const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
    setOverflow((old) => (old.left === left && old.right === right ? old : { left, right }));
  }, []);

  useLayoutEffect(() => { measure(); }, [measure, tabs.length]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    el.addEventListener('scroll', measure, { passive: true });
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    observer?.observe(el);
    return () => { el.removeEventListener('scroll', measure); observer?.disconnect(); };
  }, [measure]);

  // The active tab is always brought into view, also after it was jumped to from the list.
  useEffect(() => {
    const node = items.current.get(activeId);
    if (node && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId, tabs.length]);

  const scrollBy = (direction: -1 | 1) => {
    const el = scroller.current;
    if (el) el.scrollBy({ left: direction * Math.max(160, el.clientWidth * 0.6), behavior: 'smooth' });
  };

  // ---- Dragging a tab. Window listeners are used, because the tab's element is moved in the DOM as the order changes.
  const stopDrag = useCallback(() => {
    document.body.classList.remove('tab-dragging');
    setDragId('');
    drag.current.active = false;
    drag.current.id = '';
  }, []);

  const reorderUnder = useCallback((x: number) => {
    const current = drag.current;
    const list = latest.current.tabs;
    const from = list.findIndex((t) => t.id === current.id);
    if (from < 0) return;
    for (let index = 0; index < list.length; index += 1) {
      const node = items.current.get(list[index].id);
      if (!node || index === from) continue;
      const box = node.getBoundingClientRect();
      const middle = box.left + box.width / 2;
      if ((index > from && x > middle && x <= box.right) || (index < from && x < middle && x >= box.left)) {
        latest.current.onMove(current.id, list[index].id);
        return;
      }
    }
  }, []);

  useEffect(() => {
    if (!dragId) return undefined;
    // While a tab is held near an edge, the strip keeps scrolling so a far tab can be reached.
    const timer = window.setInterval(() => {
      const el = scroller.current;
      if (!el || !drag.current.active) return;
      const box = el.getBoundingClientRect();
      if (drag.current.x < box.left + EDGE_PX) el.scrollLeft -= SCROLL_STEP;
      else if (drag.current.x > box.right - EDGE_PX) el.scrollLeft += SCROLL_STEP;
      else return;
      reorderUnder(drag.current.x);
    }, 16);
    return () => window.clearInterval(timer);
  }, [dragId, reorderUnder]);

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>, id: string) => {
    if (event.button !== 0 || tabs.length < 2) return;
    drag.current = { id, startX: event.clientX, x: event.clientX, active: false, suppressClick: false };
    const move = (e: PointerEvent) => {
      const current = drag.current;
      if (!current.id) return;
      current.x = e.clientX;
      if (!current.active) {
        if (Math.abs(e.clientX - current.startX) < DRAG_START_PX) return;
        current.active = true;
        document.body.classList.add('tab-dragging');
        setDragId(current.id);
      }
      reorderUnder(e.clientX);
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      // The click that follows a drag must not also switch tabs.
      if (drag.current.active) {
        drag.current.suppressClick = true;
        window.setTimeout(() => { drag.current.suppressClick = false; }, 0);
      }
      stopDrag();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  const keys = (event: KeyboardEvent, index: number) => {
    const last = tabs.length - 1;
    // Alt + Left / Right moves the tab itself.
    if (event.altKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      const target = tabs[event.key === 'ArrowRight' ? Math.min(last, index + 1) : Math.max(0, index - 1)];
      event.preventDefault();
      if (target && target.id !== tabs[index].id) onMove(tabs[index].id, target.id);
      return;
    }
    const target = event.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
        : event.key === 'Home' ? 0 : event.key === 'End' ? last : -1;
    if (target < 0) return;
    event.preventDefault();
    const next = tabs[target];
    onActivate(next.id);
    labels.current.get(next.id)?.focus();
  };

  const showAll = tabs.length > ALL_TABS_FROM || overflow.left || overflow.right;
  const unsent = tabs.filter((t) => t.dirty).length;

  return (
    <div className="tab-strip">
      {(overflow.left || overflow.right) && (
        <button type="button" className="tab-scroll" aria-label="Scroll tabs left" disabled={!overflow.left} onClick={() => scrollBy(-1)}><Icon name="chevron-left" size={14} /></button>
      )}
      <div className="tab-bar" role="tablist" aria-label="Open requests" ref={scroller}>
        {tabs.map((tab, index) => {
          const active = tab.id === activeId;
          return (
            <div
              className={`tab-item${active ? ' active' : ''}${dragId === tab.id ? ' dragging' : ''}`} key={tab.id}
              ref={(node) => { if (node) items.current.set(tab.id, node); else items.current.delete(tab.id); }}
            >
              <button
                type="button" role="tab" id={`tab-${tab.id}`} aria-selected={active} tabIndex={active ? 0 : -1}
                className="tab-label" title={`${tab.title || 'Request'} (drag to reorder, Alt + arrows to move)`}
                ref={(node) => { if (node) labels.current.set(tab.id, node); else labels.current.delete(tab.id); }}
                onPointerDown={(event) => onPointerDown(event, tab.id)}
                onClick={() => { if (!drag.current.suppressClick) onActivate(tab.id); }} onKeyDown={(event) => keys(event, index)}
              >
                <span className="tab-title">{tab.title || 'Request'}</span>
                {tab.dirty && <span className="tab-dirty" role="img" aria-label="Unsent edits" />}
              </button>
              <button type="button" className="tab-close" aria-label={`Close tab ${tab.title || 'Request'}`} tabIndex={-1} onClick={() => onClose(tab.id)}>
                <Icon name="close" size={12} />
              </button>
            </div>
          );
        })}
      </div>
      {(overflow.left || overflow.right) && (
        <button type="button" className="tab-scroll" aria-label="Scroll tabs right" disabled={!overflow.right} onClick={() => scrollBy(1)}><Icon name="chevron-right" size={14} /></button>
      )}
      {showAll && (
        <AllTabs
          tabs={tabs} activeId={activeId} unsent={unsent} open={menuOpen} onOpenChange={setMenuOpen}
          onActivate={onActivate} onClose={onClose} onCloseMany={onCloseMany}
        />
      )}
    </div>
  );
}

function AllTabs({ tabs, activeId, unsent, open, onOpenChange, onActivate, onClose, onCloseMany }: {
  tabs: Tab[];
  activeId: string;
  unsent: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onCloseMany: (mode: CloseMode) => void;
}) {
  const root = useRef<HTMLDivElement | null>(null);
  const button = useRef<HTMLButtonElement | null>(null);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    const outside = (event: MouseEvent) => { if (root.current && !root.current.contains(event.target as Node)) onOpenChange(false); };
    document.addEventListener('mousedown', outside);
    return () => document.removeEventListener('mousedown', outside);
  }, [open, onOpenChange]);
  useEffect(() => { if (!open) setQuery(''); }, [open]);

  const wanted = query.trim().toLowerCase();
  const shown = wanted ? tabs.filter((t) => (t.title || 'Request').toLowerCase().includes(wanted)) : tabs;
  const clean = tabs.length - unsent;
  const close = () => { onOpenChange(false); button.current?.focus(); };
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.stopPropagation(); close(); return; }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const rows = [...(root.current?.querySelectorAll<HTMLElement>('.tab-all-row') ?? [])];
    if (rows.length === 0) return;
    event.preventDefault();
    const at = rows.indexOf(document.activeElement as HTMLElement);
    const next = event.key === 'ArrowDown' ? (at + 1) % rows.length : (at <= 0 ? rows.length - 1 : at - 1);
    rows[next].focus();
  };

  return (
    <div className="tab-all" ref={root}>
      <button
        type="button" className="tab-all-button" ref={button} aria-haspopup="dialog" aria-expanded={open}
        aria-label={`All tabs, ${tabs.length} open`} onClick={() => onOpenChange(!open)}
      >
        <span>All tabs</span><b className="tab-all-count">{tabs.length}</b><Icon name="chevron-down" size={12} />
      </button>
      {open && (
        <div className="tab-all-menu" role="dialog" aria-label="All open tabs" onKeyDown={keys}>
          <p className="tab-all-summary" role="status">{tabs.length} open{unsent > 0 ? ` · ${unsent} with unsent edits` : ''}</p>
          {tabs.length > SEARCH_FROM && (
            <input
              type="search" className="tab-all-search" aria-label="Filter open tabs" placeholder="Filter tabs" value={query}
              onChange={(event) => setQuery(event.target.value)} autoFocus
            />
          )}
          <ul className="tab-all-list">
            {shown.map((tab) => (
              <li key={tab.id} className={`tab-all-item${tab.id === activeId ? ' active' : ''}`}>
                <button type="button" className="tab-all-row" aria-current={tab.id === activeId ? 'true' : undefined} onClick={() => { onActivate(tab.id); close(); }}>
                  <span className="tab-all-name">{tab.title || 'Request'}</span>
                  {tab.dirty && <span className="tab-dirty" role="img" aria-label="Unsent edits" />}
                </button>
                <button type="button" className="tab-close" aria-label={`Close tab ${tab.title || 'Request'}`} onClick={() => onClose(tab.id)}><Icon name="close" size={12} /></button>
              </li>
            ))}
            {shown.length === 0 && <li className="tab-all-empty">No tab matches “{query}”.</li>}
          </ul>
          <div className="tab-all-actions">
            <button type="button" disabled={tabs.length < 2} onClick={() => { onCloseMany('others'); close(); }}>Close others</button>
            <button type="button" disabled={clean === 0 || unsent === 0} title="Keeps the tabs that have unsent edits" onClick={() => { onCloseMany('clean'); close(); }}>Close tabs without edits</button>
            <button type="button" className="danger" onClick={() => { onCloseMany('all'); close(); }}>Close all</button>
          </div>
        </div>
      )}
    </div>
  );
}
