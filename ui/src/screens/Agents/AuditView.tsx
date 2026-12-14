import { agentStrings, formatTime } from './model.ts';
import type { AuditEntry, AuditVerification } from './model.ts';

const label = (e: AuditEntry) => [e.type, e.event || e.tool, e.outcome, e.code].filter(Boolean).join(' · ');

export function AuditView({ entries, verification, onExport }: { entries: AuditEntry[]; verification: AuditVerification | null; onExport: () => void }) {
  return (
    <div className="agent-audit">
      {verification && (
        <p className={`agent-chain ${verification.ok ? 'ok' : 'broken'}`} role={verification.ok ? 'status' : 'alert'}>
          {verification.ok ? `${agentStrings.chainOk} ${verification.entries} entr${verification.entries === 1 ? 'y' : 'ies'}.` : agentStrings.chainBroken(verification.brokenAt || 0)}
          {verification.warnings.map((w) => <span key={w} className="agent-hint"> {w}</span>)}
        </p>
      )}
      {entries.length === 0 ? <p className="agent-empty">{agentStrings.noAudit}</p> : (
        <table className="agent-audit-table">
          <caption className="sr-only">Recent agent activity, newest first</caption>
          <thead><tr><th scope="col">#</th><th scope="col">Time</th><th scope="col">What happened</th></tr></thead>
          <tbody>{entries.map((e) => <tr key={e.seq}><td>{e.seq}</td><td>{formatTime(e.at)}</td><td>{label(e)}{e.operationId ? ` · ${e.operationId}` : ''}</td></tr>)}</tbody>
        </table>
      )}
      <div className="button-row"><button type="button" className="button button-secondary" onClick={onExport}>{agentStrings.download}</button></div>
    </div>
  );
}
