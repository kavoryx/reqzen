import { useEffect, useRef, useState } from 'react';
import type { ProfileState } from './model.ts';
import { switchTo } from './switch.ts';

/** The profile in use, in the title bar, shown once there is more than one. A menu switches or opens the settings. */
export function ProfileChip({ state, onManage, onNotify }: { state: ProfileState; onManage: () => void; onNotify: (message: string) => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = (event: MouseEvent) => { if (root.current && !root.current.contains(event.target as Node)) setOpen(false); };
    const key = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div className="profile-chip no-drag" ref={root}>
      <button type="button" className={`profile-chip-button${state.sensitive ? ' sensitive' : ''}`} aria-haspopup="menu" aria-expanded={open} aria-label={`Profile: ${state.activeName}${state.sensitive ? ' (sensitive)' : ''}. Switch profile`} onClick={() => setOpen((v) => !v)}>
        <span className="profile-chip-name">{state.activeName}</span>{state.sensitive && <span className="profile-chip-flag">Sensitive</span>}
      </button>
      {open && (
        <div className="profile-menu" role="menu" aria-label="Profiles">
          {state.profiles.map((p) => (
            <button key={p.id} type="button" role="menuitemradio" aria-checked={p.id === state.active} className="profile-menu-item" onClick={async () => { setOpen(false); const message = await switchTo(state, p); if (message) onNotify(message); }}>
              <span>{p.name}</span>{p.sensitive && <span className="profile-chip-flag">Sensitive</span>}{p.id === state.active && <span className="profile-menu-current">In use</span>}
            </button>
          ))}
          <button type="button" role="menuitem" className="profile-menu-item profile-menu-manage" onClick={() => { setOpen(false); onManage(); }}>Manage profiles…</button>
        </div>
      )}
    </div>
  );
}
