// "Found on this computer" (step S42). Candidates are folder NAMES from the main process; the API count of a card is computed lazily, one card at a time,
// by the normal project finder (local, no network). The user chooses Scan; nothing is scanned or sent before that.
import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.ts';
import type { Project } from '../../types/workspace.ts';
import { homeStrings } from './strings.ts';

export interface Candidate { name: string; path: string; manifest: string; rootName: string }
export type CardState = { phase: 'waiting' } | { phase: 'counting' } | { phase: 'counted'; operations: number; frameworks: string[]; projects: Project[] } | { phase: 'empty' } | { phase: 'failed' };

const AUTO_COUNT = 4;
const HIDE_KEY = 'reqzen.discovery.hidden.v1';
export const loadDiscoveryHidden = (): boolean => { try { return window.localStorage.getItem(HIDE_KEY) === '1'; } catch { return false; } };
const saveDiscoveryHidden = () => { try { window.localStorage.setItem(HIDE_KEY, '1'); } catch { /* hidden for this session only */ } };

export function DiscoveredCards({ items, states, busy, onCount, onScan, onHide }: {
  items: Candidate[]; states: Record<string, CardState>; busy: boolean; onCount: (item: Candidate) => void; onScan: (item: Candidate) => void; onHide: () => void;
}) {
  const visible = items.filter((item) => { const s = states[item.path]; return !s || (s.phase !== 'empty' && s.phase !== 'failed'); });
  if (visible.length === 0) return null;
  return (
    <section className="discovered" aria-labelledby="discovered-title">
      <header>
        <h2 id="discovered-title">{homeStrings.foundTitle}</h2>
        <button type="button" className="link-button" onClick={onHide}>{homeStrings.foundHide}</button>
      </header>
      <p className="discovered-note">{homeStrings.foundNote}</p>
      <ul className="discovered-cards">
        {visible.map((item) => {
          const state = states[item.path] || { phase: 'waiting' as const };
          return (
            <li key={item.path} className="discovered-card">
              <div className="discovered-main">
                <strong>{item.name}</strong>
                <small>{homeStrings.inFolder(item.rootName)}</small>
                <span className="discovered-chips">
                  {state.phase === 'counted' && state.frameworks.map((f) => <span className="chip" key={f}>{f}</span>)}
                  {state.phase === 'counted' ? <span className="chip chip-count">{homeStrings.apis(state.operations)}</span>
                    : state.phase === 'counting' ? <span className="chip chip-muted" role="status">{homeStrings.counting}</span> : null}
                </span>
              </div>
              <div className="discovered-actions">
                {state.phase === 'waiting' && <button type="button" className="button button-secondary" disabled={busy} onClick={() => onCount(item)} aria-label={`${homeStrings.countApis} in ${item.name}`}>{homeStrings.countApis}</button>}
                {state.phase === 'counted' && <button type="button" className="button button-primary" disabled={busy} onClick={() => onScan(item)} aria-label={`${homeStrings.scan} ${item.name}`}>{homeStrings.scan}</button>}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function DiscoveredProjects({ busy, onScan }: { busy: boolean; onScan: (projects: Project[], item: Candidate) => void }) {
  const [items, setItems] = useState<Candidate[]>([]);
  const [states, setStates] = useState<Record<string, CardState>>({});
  const [hidden, setHidden] = useState(loadDiscoveryHidden);
  const counting = useRef(false);
  const queue = useRef<Candidate[]>([]);
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    if (hidden) return undefined;
    void (async () => {
      try {
        const result = await api.discoverProjects({}) as { ok?: boolean; projects?: Candidate[] };
        if (!alive.current || result.ok === false) return;
        const found = Array.isArray(result.projects) ? result.projects.slice(0, 12) : [];
        setItems(found);
        queue.current = found.slice(0, AUTO_COUNT);
        void drain();
      } catch { /* discovery is optional */ }
    })();
    return () => { alive.current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hidden]);

  const set = (item: Candidate, state: CardState) => { if (alive.current) setStates((current) => ({ ...current, [item.path]: state })); };

  async function countOne(item: Candidate) {
    set(item, { phase: 'counting' });
    try {
      const result = await api.findLocalProjects({ folder: item.path }) as { ok?: boolean; projects?: Project[] };
      const projects = Array.isArray(result.projects) ? result.projects : [];
      const operations = projects.reduce((sum, p) => sum + (p.operations || 0), 0);
      if (result.ok === false) set(item, { phase: 'failed' });
      else if (operations === 0) set(item, { phase: 'empty' });
      else set(item, { phase: 'counted', operations, frameworks: [...new Set(projects.flatMap((p) => p.frameworks || []))].sort().slice(0, 3), projects });
    } catch { set(item, { phase: 'failed' }); }
  }

  // One card at a time, with a pause between, so a large project cannot freeze the page.
  async function drain() {
    if (counting.current) return;
    counting.current = true;
    try {
      while (alive.current && queue.current.length > 0) {
        const next = queue.current.shift() as Candidate;
        await countOne(next);
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
    } finally { counting.current = false; }
  }

  const onCount = (item: Candidate) => { queue.current.push(item); void drain(); };
  const onScanItem = (item: Candidate) => { const state = states[item.path]; if (state && state.phase === 'counted') onScan(state.projects.map((p) => ({ ...p, absolute: p.absolute || item.path })), item); };
  if (hidden) return null;
  return <DiscoveredCards items={items} states={states} busy={busy} onCount={onCount} onScan={onScanItem} onHide={() => { saveDiscoveryHidden(); setHidden(true); }} />;
}
