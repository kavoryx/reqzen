// Home ask bar (step S40). One box for a question, a curl command, a Git address or a pasted file. It only detects and previews;
// every action is a button the user presses, and nothing on this screen contacts the network.
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { classifyInput, LIMITS } from '../../ingest.mjs';
import type { InputKind } from '../../ingest.mjs';
import { askStrings, kindCopy, kindNames } from './strings.ts';
import { emptyInput } from './readDropped.ts';
import type { AskInput } from './readDropped.ts';

export type AskAction =
  | { type: 'chat'; text: string }
  | { type: 'curl'; text: string }
  | { type: 'github'; url: string }
  | { type: 'local-scan' };

const LIVE_LIMIT = 200_000;

export function actionFor(kind: InputKind, input: AskInput, chatAvailable: boolean): AskAction | null {
  const text = input.text.trim();
  if (kind === 'text') return chatAvailable && text ? { type: 'chat', text } : null;
  if (kind === 'curl') return { type: 'curl', text };
  if (kind === 'repo-url') return { type: 'github', url: /^[\w.-]+\/[\w.-]+$/.test(text) ? `https://github.com/${text}` : text };
  if (kind === 'project-folder') return { type: 'local-scan' };
  return null;
}

export function AskBar({ value, onChange, onAction, onFiles, chatAvailable, busy }: {
  value: AskInput; onChange: (next: AskInput) => void; onAction: (action: AskAction) => void; onFiles: (files: FileList) => void;
  chatAvailable: boolean; busy: boolean;
}) {
  const id = useId();
  const picker = useRef<HTMLInputElement>(null);
  const [chosen, setChosen] = useState<InputKind | null>(null);
  useEffect(() => { setChosen(null); }, [value.text, value.name]);
  const live = value.text.length <= LIVE_LIMIT;
  const result = useMemo(() => (value.note === 'folder'
    ? { kind: 'project-folder' as InputKind, confidence: 0.8, ambiguous: false, alternatives: [], warnings: [askStrings.folderDropped], reasons: [], preview: { title: 'Project folder', lines: [value.name] } }
    : live && (value.text.trim() || value.name) ? classifyInput({ text: value.text, name: value.name, size: value.size }) : null), [value, live]);

  const note = value.note === 'binary' ? askStrings.binary : value.note === 'too-large' ? askStrings.tooLarge : '';
  const kind: InputKind | null = result ? (chosen && (chosen === result.kind || result.alternatives.some((a) => a.kind === chosen)) ? chosen : result.kind) : null;
  const copy = kind ? kindCopy[kind] : null;
  const action = kind && result ? actionFor(kind, value, chatAvailable) : null;
  const options: InputKind[] = result && result.ambiguous ? [result.kind, ...result.alternatives.map((a) => a.kind)].filter((k, i, all) => all.indexOf(k) === i) : [];
  const waiting = !!result?.ambiguous && !chosen;

  const run = () => { if (action && !busy && !waiting) onAction(action); };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); run(); }
  };
  const change = (next: AskInput) => { setChosen(null); onChange(next); };

  return (
    <section className="ask-bar" aria-labelledby={`${id}-label`}>
      <label id={`${id}-label`} htmlFor={`${id}-input`} className="ask-label">{askStrings.label}</label>
      <p id={`${id}-hint`} className="ask-hint">{askStrings.hint}</p>
      <div className="ask-row">
        <textarea
          id={`${id}-input`} className="ask-input" rows={2} value={value.text} maxLength={LIMITS.maxBytes}
          placeholder={askStrings.placeholder} aria-describedby={`${id}-hint ${id}-result`}
          onChange={(event) => change({ text: event.target.value, name: '', size: event.target.value.length })} onKeyDown={onKey}
        />
        <div className="ask-buttons">
          <button type="button" className="button button-secondary" onClick={() => picker.current?.click()}>{askStrings.chooseFile}</button>
          {(value.text || value.name || value.note) && <button type="button" className="button button-secondary" onClick={() => change(emptyInput)}>{askStrings.clear}</button>}
        </div>
        <input ref={picker} type="file" tabIndex={-1} aria-hidden="true" className="ask-file" onChange={(event) => { if (event.target.files?.length) onFiles(event.target.files); event.target.value = ''; }} />
      </div>
      <div id={`${id}-result`} className="ask-result" role="status" aria-live="polite">
        {note && <p className="ask-warning">{note}</p>}
        {!live && !note && <p className="ask-muted">This is long, so it is inspected when you press Enter or drop it again.</p>}
        {result && !note && kind && copy && (
          <div className="ask-card">
            <p className="ask-detected"><span>{askStrings.detected}</span> <strong>{result.preview.title}</strong>{value.name && <code>{value.name}</code>}</p>
            {result.preview.lines.length > 0 && <ul className="ask-lines">{result.preview.lines.map((line, i) => <li key={i}>{line}</li>)}</ul>}
            {result.warnings.map((w) => <p key={w} className="ask-warning">{w}</p>)}
            {options.length > 1 && (
              <fieldset className="ask-choose">
                <legend>{askStrings.didYouMean}</legend>
                {options.map((option) => (
                  <label key={option}><input type="radio" name={`${id}-kind`} checked={chosen === option} onChange={() => setChosen(option)} /> {kindNames[option]}</label>
                ))}
              </fieldset>
            )}
            {waiting && <p className="ask-muted">{askStrings.needsChoice}</p>}
            {kind === 'text' && !chatAvailable && <p className="ask-muted">{askStrings.chatOff}</p>}
            {copy.note && <p className="ask-muted">{copy.note}</p>}
            <div className="ask-actions">
              <button type="button" className="button button-primary" disabled={!action || busy || waiting} onClick={run}>{copy.label}</button>
              <span className="ask-muted">{askStrings.noNetwork}</span>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
