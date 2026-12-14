import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatCard } from './types.ts';

type ApprovalCardData = Extract<ChatCard, { type: 'approval' }>;

// The exact requests first, then the buttons. For a write or production plan, focus starts on Cancel. Approve stays disabled until
// every risky step is ticked, the environment name is typed (production), and nothing blocks the plan. The digest shown is the one
// the main process checks: a changed plan gets a new digest and a new card.
export function ApprovalCard({ card, busy, tokenAvailable, onApprove, onCancel, onAllowProduction }: { card: ApprovalCardData; busy: boolean; tokenAvailable: boolean; onAllowProduction: () => void; onApprove: (input: { digest: string; confirmations: string[]; confirmEnvironment: string; useToken: boolean }) => void; onCancel: () => void }) {
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [typed, setTyped] = useState('');
  const [useToken, setUseToken] = useState(card.useAccessToken && tokenAvailable);
  const approve = useRef<HTMLButtonElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { setTicked(new Set()); setTyped(''); }, [card.digest]);
  useEffect(() => { (card.defaultFocus === 'cancel' ? cancel : approve).current?.focus(); }, [card.digest, card.defaultFocus]);
  const allTicked = card.requiredConfirmations.every((id) => ticked.has(id));
  const nameOk = !card.typeEnvironmentName || (card.environment !== null && typed === card.environment.name);
  const blocked = card.blocked.length > 0;
  const ready = allTicked && nameOk && !blocked && !busy;
  const envClass = card.environment?.production ? 'env-production' : 'env-other';
  const needs = useMemo(() => [!allTicked && 'tick each step that changes data', !nameOk && 'type the environment name'].filter(Boolean).join(' and '), [allTicked, nameOk]);
  return (
    <div
      className={`chat-card chat-approval ${envClass}`}
      ref={root}
      role="dialog"
      aria-modal="false"
      aria-labelledby="chat-approval-title"
      aria-describedby="chat-approval-summary"
      onKeyDown={(event) => {
        if (event.key !== 'Tab') return;
        const items = Array.from(root.current?.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled])') || []);
        if (items.length === 0) return;
        const first = items[0]; const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }}
    >
      <h3 id="chat-approval-title" tabIndex={-1} data-chat-focus>Approve this plan</h3>
      <p id="chat-approval-summary" className="chat-summary">
        {card.steps.length} step{card.steps.length === 1 ? '' : 's'} in <strong className={`chat-env-badge ${envClass}`}>{card.environment ? card.environment.name : 'no environment'}{card.environment?.production ? ' (production)' : ''}</strong>.
        {' '}{card.writeCount > 0 ? `${card.writeCount} step${card.writeCount === 1 ? '' : 's'} change${card.writeCount === 1 ? 's' : ''} data${card.destructiveCount > 0 ? ` (${card.destructiveCount} destructive)` : ''}.` : 'Reads only.'}
        {' '}Plan digest <code title={card.digest}>{card.digestShort}</code>.
      </p>
      {blocked && <ul className="chat-error" role="alert">{card.blocked.map((r) => <li key={r}>{r}</li>)}</ul>}
      {blocked && card.environment?.production && !card.productionOptIn && <button type="button" className="button button-secondary" disabled={busy} onClick={onAllowProduction}>Allow this plan to run in production</button>}
      <ol className="chat-requests" aria-label="Exact requests">
        {card.steps.map((step) => (
          <li key={step.id} className={step.write ? 'chat-request chat-write' : 'chat-request'}>
            <p className="chat-request-line"><span className={`method method-${(step.request?.method || '').toLowerCase()}`}>{step.request?.method}</span> <code>{step.request?.url}</code> <span className="chat-step-id">{step.id}</span></p>
            {step.request && Object.keys(step.request.headers).length > 0 && <pre className="chat-pre" aria-label={`Headers for ${step.id}`}>{Object.entries(step.request.headers).map(([k, v]) => `${k}: ${v}`).join('\n')}</pre>}
            {step.request?.body && <pre className="chat-pre" aria-label={`Body for ${step.id}`}>{JSON.stringify(step.request.body, null, 2)}</pre>}
            {step.request && step.request.bound.length > 0 && <ul className="chat-chips" aria-label="Values taken from earlier responses">{step.request.bound.map((b) => <li key={b.name}>{b.name} from {b.from}</li>)}</ul>}
            {step.reasons.length > 0 && <ul className="chat-chips chat-warnings" aria-label="Risks">{step.reasons.map((r) => <li key={r}>{r}</li>)}</ul>}
            {step.needsConfirmation && (
              <label className="chat-confirm">
                <input type="checkbox" checked={ticked.has(step.id)} onChange={(event) => { const next = new Set(ticked); if (event.target.checked) next.add(step.id); else next.delete(step.id); setTicked(next); }} />
                {' '}I confirm step {step.id}{step.destructive ? ' (destructive)' : step.write ? ' (changes data)' : ''}
              </label>
            )}
          </li>
        ))}
      </ol>
      {tokenAvailable && <label className="chat-confirm"><input type="checkbox" checked={useToken} onChange={(event) => setUseToken(event.target.checked)} /> Send the current access token (shown masked above)</label>}
      {card.typeEnvironmentName && card.environment && (
        <label className="chat-typed">Type <strong>{card.environment.name}</strong> to confirm
          <input type="text" value={typed} autoComplete="off" onChange={(event) => setTyped(event.target.value)} aria-invalid={typed !== '' && !nameOk} />
        </label>
      )}
      <div className="chat-actions">
        <button ref={cancel} type="button" className="button button-secondary" onClick={onCancel}>Cancel</button>
        <button ref={approve} type="button" className="button button-primary" disabled={!ready} aria-describedby={!ready && needs ? 'chat-approve-help' : undefined} onClick={() => onApprove({ digest: card.digest, confirmations: [...ticked], confirmEnvironment: typed, useToken })}>Approve &amp; run</button>
      </div>
      {!ready && !blocked && needs && <p id="chat-approve-help" className="chat-muted">To approve, {needs}.</p>}
    </div>
  );
}
