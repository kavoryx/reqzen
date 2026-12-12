// The open requests as tabs (step S70). Shown inside the request builder when more than one request is open.
import { useRef } from 'react';
import type { KeyboardEvent } from 'react';
import { Icon } from '../Icon/index.tsx';
import type { Tab } from '../../state/tabs.ts';

export function TabBar({ tabs, activeId, onActivate, onClose }: {
  tabs: Tab[];
  activeId: string;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
}) {
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const move = (event: KeyboardEvent, index: number) => {
    const last = tabs.length - 1;
    const target = event.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : event.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
        : event.key === 'Home' ? 0 : event.key === 'End' ? last : -1;
    if (target < 0) return;
    event.preventDefault();
    const next = tabs[target];
    onActivate(next.id);
    refs.current.get(next.id)?.focus();
  };
  return (
    <div className="tab-bar" role="tablist" aria-label="Open requests">
      {tabs.map((tab, index) => {
        const active = tab.id === activeId;
        return (
          <div className={`tab-item${active ? ' active' : ''}`} key={tab.id}>
            <button
              type="button" role="tab" id={`tab-${tab.id}`} aria-selected={active} tabIndex={active ? 0 : -1}
              className="tab-label" title={tab.title}
              ref={(node) => { if (node) refs.current.set(tab.id, node); else refs.current.delete(tab.id); }}
              onClick={() => onActivate(tab.id)} onKeyDown={(event) => move(event, index)}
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
  );
}
