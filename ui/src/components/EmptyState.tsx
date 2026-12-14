// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import type { ReactNode } from 'react';
import { Icon } from './Icon/index.tsx';

export function EmptyState({ title, text, action }: { title: string; text: string; action?: ReactNode }) {
  return <div className="empty-state"><span className="empty-icon"><Icon name="document" /></span><strong>{title}</strong><p>{text}</p>{action}</div>;
}
