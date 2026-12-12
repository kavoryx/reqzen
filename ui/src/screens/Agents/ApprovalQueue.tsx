import { useState } from 'react';
import { agentStrings, canApprove, formatTime, riskChips, shortDigest } from './model.ts';
import type { AgentAction } from './model.ts';

// One card per action an assistant asked for. It shows the exact request (token masked), the environment, the risk and the digest.
// Approving is the only way anything is sent, and it needs the digest this card shows.
function ActionCard({ action, busy, onApprove, onReject }: { action: AgentAction; busy: boolean; onApprove: (action: AgentAction, typed: string) => void; onReject: (action: AgentAction) => void }) {
  const [typed, setTyped] = useState('');
  const preview = action.preview;
  const prod = action.environment.production;
  return (
    <article className={`agent-action ${prod ? 'production' : ''}`} aria-label={`${action.operationId} from ${action.profileName}`}>
      <header>
        <strong>{action.profileName}</strong> asks to run <code>{action.operationId}</code>
        <span className={`agent-env ${prod ? 'production' : ''}`}>{action.environment.name}{prod ? ' · production' : ''}</span>
      </header>
      <div className="agent-chips">{riskChips(action).map((chip) => <span key={chip} className="agent-chip">{chip}</span>)}</div>
      {preview && (
        <pre className="agent-request" aria-label="Exact request">{`${preview.method} ${preview.url}\n${Object.entries(preview.headers || {}).map(([k, v]) => `${k}: ${v}`).join('\n')}${preview.body ? `\n\n${JSON.stringify(preview.body, null, 2)}` : ''}`}</pre>
      )}
      <p className="agent-meta">Digest {shortDigest(action.digest)} · asked at {formatTime(action.createdAt)} · {action.status === 'pending' ? `waits until ${formatTime(action.expiresAt)}` : action.status}</p>
      {action.status === 'pending' && (
        <div className="agent-decide">
          {action.requiresEnvironmentName && (
            <label>{agentStrings.typeName(action.environment.name)}<input type="text" value={typed} onChange={(event) => setTyped(event.target.value)} autoComplete="off" /></label>
          )}
          <button type="button" className="button button-primary" disabled={busy || !canApprove(action, typed)} onClick={() => onApprove(action, typed)}>{agentStrings.approve}</button>
          <button type="button" className="button button-secondary" disabled={busy} onClick={() => onReject(action)}>{agentStrings.reject}</button>
        </div>
      )}
      {action.result && <p className="agent-result" role="status">{action.result.ok ? `Sent. Answer ${action.result.status ?? ''}.` : `Not completed. ${action.result.note || ''}`}</p>}
    </article>
  );
}

export function ApprovalQueue({ actions, busy, onApprove, onReject }: { actions: AgentAction[]; busy: boolean; onApprove: (action: AgentAction, typed: string) => void; onReject: (action: AgentAction) => void }) {
  const pending = actions.filter((a) => a.status === 'pending');
  const recent = actions.filter((a) => a.status !== 'pending').slice(0, 10);
  if (actions.length === 0) return <p className="agent-empty">{agentStrings.noApprovals}</p>;
  return (
    <div className="agent-approvals">
      {pending.map((action) => <ActionCard key={action.actionId} action={action} busy={busy} onApprove={onApprove} onReject={onReject} />)}
      {recent.length > 0 && <h3>Decided</h3>}
      {recent.map((action) => <ActionCard key={action.actionId} action={action} busy={busy} onApprove={onApprove} onReject={onReject} />)}
    </div>
  );
}
