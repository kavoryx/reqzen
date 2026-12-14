import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from '../Icon/index.tsx';
import type { Environment } from '../../types/workspace.ts';
import type { TokenState } from '../../lib/tokenState.ts';

/** One bar: project · environment (with a PROD chip) · token state. The token popover is passed as children. */
export function ContextBar({ projectName, environments, activeEnvironmentId, onEnvironment, state, open, onToggle, children }: {
  projectName: string;
  environments: Environment[];
  activeEnvironmentId: string;
  onEnvironment: (id: string) => void;
  state: TokenState;
  open: boolean;
  onToggle: (open: boolean) => void;
  children?: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLButtonElement>(null);
  const active = environments.find((environment) => (environment.id || environment.environmentId) === activeEnvironmentId);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (root.current && event.target instanceof Node && !root.current.contains(event.target)) onToggle(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      onToggle(false);
      pill.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape, true);
    return () => { document.removeEventListener('pointerdown', outside); document.removeEventListener('keydown', escape, true); };
  }, [open, onToggle]);

  return (
    <div className="context-bar no-drag" role="group" aria-label="Workspace context" ref={root}>
      {projectName && <><span className="context-project" title={projectName}>{projectName}</span><span className="context-sep" aria-hidden="true">·</span></>}
      {environments.length > 0 && (
        <label className="environment-picker">
          <span className={`environment-dot ${active?.production ? 'production' : ''}`} aria-hidden="true" />
          <span className="sr-only">Active environment</span>
          <select value={activeEnvironmentId} onChange={(event) => onEnvironment(event.target.value)}>
            {environments.map((environment) => (
              <option key={environment.id || environment.environmentId} value={environment.id || environment.environmentId}>
                {environment.name}{environment.production ? ' · Production' : ''}
              </option>
            ))}
          </select>
          {active?.production && <span className="prod-badge">PROD</span>}
        </label>
      )}
      <button ref={pill} className={`token-chip token-${state.kind}`} type="button" aria-expanded={open} aria-controls="token-popover" aria-haspopup="dialog" onClick={() => onToggle(!open)} title="Manage the access token shared by this workspace">
        <span aria-hidden="true"><Icon name="key" /></span>
        <span>{state.label}</span>
        <span aria-hidden="true"><Icon name={open ? 'chevron-up' : 'chevron-down'} /></span>
      </button>
      {open && children}
    </div>
  );
}
