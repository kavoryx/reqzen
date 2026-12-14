import { useState } from 'react';
import type { FlowInput } from './types.ts';

// "Save as flow" after an approved run. Literal inputs become parameters only for the ones ticked here.
export function FlowSave({ inputs, busy, error, onSave }: { inputs: FlowInput[]; busy: boolean; error: string; onSave: (name: string, parameterize: Array<{ stepId: string; input: string }>) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  if (!open) return <button type="button" className="button button-secondary" onClick={() => setOpen(true)}>Save as flow</button>;
  const key = (i: FlowInput) => `${i.stepId}.${i.input}`;
  return (
    <form className="chat-flow-save" aria-label="Save as flow" onSubmit={(event) => { event.preventDefault(); onSave(name.trim(), inputs.filter((i) => picked.has(key(i))).map((i) => ({ stepId: i.stepId, input: i.input }))); }}>
      <label>Flow name<input type="text" value={name} maxLength={80} autoFocus onChange={(event) => setName(event.target.value)} /></label>
      {inputs.length > 0 && (
        <fieldset>
          <legend>Ask for these values each time (optional)</legend>
          {inputs.map((i) => (
            <label key={key(i)} className="chat-confirm">
              <input type="checkbox" checked={picked.has(key(i))} onChange={(event) => { const next = new Set(picked); if (event.target.checked) next.add(key(i)); else next.delete(key(i)); setPicked(next); }} />
              {' '}{i.stepId} · {i.input} (now: <code>{i.value}</code>)
            </label>
          ))}
        </fieldset>
      )}
      <p className="chat-muted">A flow keeps the steps and values, never tokens or responses. Running it asks for approval again.</p>
      {error && <p className="chat-error" role="alert">{error}</p>}
      <div className="chat-actions">
        <button type="button" className="button button-secondary" onClick={() => setOpen(false)}>Cancel</button>
        <button type="submit" className="button button-primary" disabled={busy || name.trim() === ''}>Save flow</button>
      </div>
    </form>
  );
}
