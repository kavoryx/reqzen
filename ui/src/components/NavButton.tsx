// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import type { ReactNode } from 'react';
import { Icon, type IconName } from './Icon/index.tsx';

export function NavButton({ active, icon, children, onClick }: { active: boolean; icon: IconName; children: ReactNode; onClick: () => void }) {
  return <button type="button" className={`nav-button ${active ? 'active' : ''}`} aria-current={active ? 'page' : undefined} onClick={onClick}><span aria-hidden="true"><Icon name={icon} /></span>{children}</button>;
}
