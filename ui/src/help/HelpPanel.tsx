import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api/client';
import { arrayOf, record } from '../bridge';
import { Button } from '../components/Button.tsx';
import { Dialog } from '../components/Dialog.tsx';
import { registry } from '../settings/registry.ts';
import { buildEntries, entryForCode, searchHelp, type ErrorInfo, type Guide, type HelpEntry } from './search.ts';

/** The help panel (step S73): searches guides, error explanations and settings offline. Opens on a search, or straight on an error code. */
export function HelpPanel({ initialQuery = '', initialCode = '', onClose, onOpenSetting, onReplayTour }: {
  initialQuery?: string; initialCode?: string; onClose: () => void;
  onOpenSetting: (section: string, id: string) => void; onReplayTour: () => void;
}) {
  const [content, setContent] = useState<{ guides: Guide[]; errors: ErrorInfo[] } | null>(null);
  const [problem, setProblem] = useState('');
  const [query, setQuery] = useState(initialQuery);
  const [openId, setOpenId] = useState('');
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    void api.helpContent().then((value) => {
      const result = record(value);
      if (!active) return;
      if (result.ok === false) { setProblem('Help could not be loaded.'); return; }
      setContent({ guides: arrayOf<Guide>(result.guides), errors: arrayOf<ErrorInfo>(result.errors) });
    }).catch(() => { if (active) setProblem('Help could not be loaded.'); });
    return () => { active = false; };
  }, []);

  const entries = useMemo(() => (content ? buildEntries({ ...content, settings: registry }) : []), [content]);
  useEffect(() => { if (initialCode && entries.length) { const e = entryForCode(entries, initialCode); if (e) setOpenId(e.id); } }, [initialCode, entries]);
  const results = useMemo(() => { const strict = searchHelp(entries, query); return strict.length || query.trim().split(/\s+/).length < 4 ? strict : searchHelp(entries, query, 12, true); }, [entries, query]);
  const opened = entries.find((e) => e.id === openId) || null;
  const guideFor = (e: HelpEntry) => (e.helpId && entries.find((x) => x.id === `guide:${e.helpId}`)) || null;

  return (
    <Dialog title="Help" detail="Searches guides, error explanations and settings. Works offline." onClose={onClose} className="help-panel">
      <div className="help-search">
        <input ref={input} type="search" autoFocus aria-label="Search help" placeholder="Search help, for example certificate, budget or backup" value={query} onChange={(event) => { setQuery(event.target.value); setOpenId(''); }} />
      </div>
      {problem && <p className="field-error" role="alert">{problem}</p>}
      {opened ? (
        <article className="help-article" aria-label={opened.title}>
          <button type="button" className="text-button" onClick={() => setOpenId('')}>← Back to results</button>
          <h3>{opened.title}</h3>
          {opened.kind === 'error' && <>
            <p><strong>Why this happens.</strong> {opened.cause}</p>
            <p><strong>What to do.</strong> {opened.remediation}</p>
            {guideFor(opened) && <button type="button" className="text-button" onClick={() => setOpenId((guideFor(opened) as HelpEntry).id)}>Read: {(guideFor(opened) as HelpEntry).title}</button>}
          </>}
          {opened.kind === 'guide' && opened.text.split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)}
          {opened.kind === 'setting' && <>
            <p>{opened.text}</p>
            <Button type="button" onClick={() => { onOpenSetting(opened.section || 'appearance', opened.settingId || ''); onClose(); }}>Open this setting</Button>
          </>}
        </article>
      ) : (
        <ul className="help-results" aria-label="Help results">
          {query.trim() && results.length === 0 && <li className="field-hint">Nothing found. Try fewer or different words.</li>}
          {results.map((entry) => (
            <li key={entry.id}><button type="button" className="help-result" onClick={() => setOpenId(entry.id)}>
              <strong>{entry.title}</strong><small>{entry.kind === 'error' ? `Error · ${entry.code}` : entry.kind === 'setting' ? 'Setting' : 'Guide'}</small>
            </button></li>
          ))}
        </ul>
      )}
      <div className="dialog-actions">
        <Button type="button" onClick={onReplayTour}>Replay the sample tour</Button>
        <Button type="button" variant="primary" onClick={onClose}>Close</Button>
      </div>
    </Dialog>
  );
}
