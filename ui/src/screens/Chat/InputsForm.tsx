import { useState } from 'react';
import type { ChatCard } from './types.ts';

type InputsCard = Extract<ChatCard, { type: 'inputs' }>;

const SOURCE_LABEL: Record<string, string> = { user: 'You entered', default: 'Default', binding: 'From an earlier step', proposed: 'Suggested – confirm', 'needs-input': 'Needs a value', missing: 'Optional' };

// The Request Builder's fields for each step, with where every value came from. Values from an earlier response are marked and
// must be confirmed; nothing is filled in silently.
export function InputsForm({ card, busy, onSet, onConfirm, onEnvironment }: { card: InputsCard; busy: boolean; onSet: (stepId: string, name: string, value: string) => void; onConfirm: (stepId: string, name: string) => void; onEnvironment: (environmentId: string, productionOptIn: boolean) => void }) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const key = (stepId: string, name: string) => `${stepId}.${name}`;
  return (
    <div className="chat-card" role="group" aria-labelledby="chat-inputs-title">
      <h3 id="chat-inputs-title" tabIndex={-1} data-chat-focus>Review inputs</h3>
      {card.problems.map((p) => <p key={p} className="chat-error" role="alert">{p}</p>)}
      <label className="chat-env">Environment
        <select value={card.environmentId} disabled={busy} onChange={(event) => onEnvironment(event.target.value, false)} aria-label="Environment for this plan">
          <option value="" disabled>Choose an environment</option>
          {card.environments.map((e) => <option key={e.environmentId} value={e.environmentId}>{e.name}{e.production ? ' (production)' : ''}</option>)}
        </select>
      </label>
      {card.environments.some((e) => e.environmentId === card.environmentId && e.production) && (
        <label className="chat-confirm"><input type="checkbox" checked={card.productionOptIn} disabled={busy} onChange={(event) => onEnvironment(card.environmentId, event.target.checked)} /> Allow this plan to run in production</label>
      )}
      {card.steps.map((step) => (
        <section key={step.id} className="chat-step" aria-label={`Step ${step.id}: ${step.label}`}>
          <h4><span className={`method method-${step.method.toLowerCase()}`}>{step.method}</span> <code>{step.path}</code> <span className="chat-step-id">{step.id}</span></h4>
          {step.inputs.length === 0 && <p className="chat-muted">This API needs no inputs.</p>}
          {step.inputs.map((input) => {
            const id = `chat-in-${step.id}-${input.name}`;
            const k = key(step.id, input.name);
            const current = drafts[k] ?? String(input.source === 'proposed' || input.source === 'binding' ? '' : input.value ?? '');
            return (
              <div key={input.name} className={`chat-input chat-input-${input.source}`}>
                <label htmlFor={id}>{input.name}{input.required ? <span className="chat-required"> (required)</span> : null}<span className="chat-source"> · {input.in} · {SOURCE_LABEL[input.source] || input.source}</span></label>
                {input.source === 'proposed' || input.source === 'binding' ? (
                  <div className="chat-bound">
                    <code title={input.expr}>from {input.from}: {input.expr.replace(/^\{\{|\}\}$/g, '')}</code>
                    {input.source === 'proposed' && <button type="button" className="button button-secondary" disabled={busy} onClick={() => onConfirm(step.id, input.name)}>Use this</button>}
                    {input.source === 'binding' && <span className="chat-ok">Confirmed</span>}
                  </div>
                ) : null}
                {input.enum && input.enum.length > 0 ? (
                  <select id={id} value={current} disabled={busy} onChange={(event) => { setDrafts({ ...drafts, [k]: event.target.value }); onSet(step.id, input.name, event.target.value); }}>
                    <option value="">—</option>
                    {input.enum.map((value) => <option key={value} value={value}>{value}</option>)}
                  </select>
                ) : (
                  <input
                    id={id}
                    type="text"
                    value={current}
                    disabled={busy}
                    placeholder={input.source === 'proposed' || input.source === 'binding' ? 'Or type a value instead' : ''}
                    onChange={(event) => setDrafts({ ...drafts, [k]: event.target.value })}
                    onBlur={() => { if (drafts[k] !== undefined && drafts[k] !== String(input.value ?? '')) onSet(step.id, input.name, drafts[k]); }}
                    onKeyDown={(event) => { if (event.key === 'Enter' && drafts[k] !== undefined) { event.preventDefault(); onSet(step.id, input.name, drafts[k]); } }}
                  />
                )}
              </div>
            );
          })}
        </section>
      ))}
      {card.missing.length > 0 && <p className="chat-muted" role="status">{card.missing.length} input{card.missing.length === 1 ? '' : 's'} still need a value or a confirmation before you can approve.</p>}
    </div>
  );
}
