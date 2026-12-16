import { useId, useState, type KeyboardEvent, type RefObject } from 'react';
import { Icon } from '../../components/Icon/index.tsx';
import type { SettingResult } from '../../settings/search.ts';

const SECTION_TITLES: Record<string, string> = {
  appearance: 'Appearance', shortcuts: 'Keyboard shortcuts', 'api-search': 'API search', contracts: 'API contracts',
  environments: 'Environments', tokens: 'Token types', variables: 'Variables', ai: 'AI model and provider',
  'scan-rules': 'Scan rules', documentation: 'Documentation', privacy: 'Privacy and data', data: 'Data', about: 'About',
};

export function sectionTitle(section: string): string {
  return SECTION_TITLES[section] || section;
}

function Highlighted({ text, ranges }: { text: string; ranges: Array<[number, number]> }) {
  if (ranges.length === 0) return <>{text}</>;
  const sorted = [...ranges].sort((a, b) => a[0] - b[0]);
  const parts: Array<{ text: string; hit: boolean }> = [];
  let cursor = 0;
  for (const [start, end] of sorted) {
    if (start < cursor) continue;
    if (start > cursor) parts.push({ text: text.slice(cursor, start), hit: false });
    parts.push({ text: text.slice(start, end), hit: true });
    cursor = end;
  }
  if (cursor < text.length) parts.push({ text: text.slice(cursor), hit: false });
  return <>{parts.map((part, index) => part.hit ? <mark className="setting-match" key={index}>{part.text}</mark> : <span key={index}>{part.text}</span>)}</>;
}

/** Combobox above the Settings rail. Searches the registry (never the DOM). `/` focuses it, `Esc` clears it. */
export function SettingsSearch({ query, onQuery, results, onSelect, inputRef, chatEnabled = false }: {
  query: string;
  onQuery: (value: string) => void;
  results: SettingResult[];
  onSelect: (result: SettingResult) => void;
  inputRef: RefObject<HTMLInputElement | null>;
  chatEnabled?: boolean;
}) {
  const listId = useId();
  const [active, setActive] = useState(0);
  const open = query.trim().length > 0;
  const activeIndex = Math.min(active, Math.max(results.length - 1, 0));
  const optionId = (index: number) => `${listId}-option-${index}`;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') { event.preventDefault(); setActive(Math.min(activeIndex + 1, results.length - 1)); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setActive(Math.max(activeIndex - 1, 0)); }
    else if (event.key === 'Enter' && open && results[activeIndex]) { event.preventDefault(); onSelect(results[activeIndex]); }
    else if (event.key === 'Escape' && query) { event.preventDefault(); event.stopPropagation(); onQuery(''); setActive(0); }
  };

  return (
    <div className="settings-search" role="search">
      <label className="sr-only" htmlFor={`${listId}-input`}>Search settings</label>
      <div className="settings-search-box">
        <span aria-hidden="true"><Icon name="search" /></span>
        <input
          id={`${listId}-input`}
          ref={inputRef}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && results.length ? optionId(activeIndex) : undefined}
          autoComplete="off"
          spellCheck={false}
          placeholder="Search settings…"
          value={query}
          onChange={(event) => { onQuery(event.target.value); setActive(0); }}
          onKeyDown={onKeyDown}
        />
        <kbd aria-hidden="true">/</kbd>
        {query && <button type="button" aria-label="Clear settings search" onClick={() => { onQuery(''); inputRef.current?.focus(); }}><Icon name="close" /></button>}
      </div>
      <div className="sr-only" role="status" aria-live="polite">{open ? `${results.length} ${results.length === 1 ? 'result' : 'results'}` : ''}</div>
      {open && (
        results.length > 0 ? (
          <ul id={listId} className="settings-search-results" role="listbox" aria-label="Matching settings">
            {results.map((result, index) => (
              <li
                key={result.entry.id}
                id={optionId(index)}
                role="option"
                aria-selected={index === activeIndex}
                className={index === activeIndex ? 'active' : ''}
                onMouseEnter={() => setActive(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => onSelect(result)}
              >
                <strong><Highlighted text={result.entry.label} ranges={result.labelRanges} /></strong>
                <span className="setting-breadcrumb">{sectionTitle(result.entry.section)}</span>
                <small>{result.entry.description}</small>
              </li>
            ))}
          </ul>
        ) : (
          <div id={listId} className="settings-search-empty" role="listbox" aria-label="Matching settings">
            <p>No setting matches “{query.trim()}”. Try “token”, “environment” or “theme”.</p>
            {chatEnabled && <button type="button" className="button button-secondary">Ask AI to find it</button>}
          </div>
        )
      )}
    </div>
  );
}
