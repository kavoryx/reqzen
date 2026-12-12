import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { Tabs } from '../../components/Tabs.tsx';
import { ApprovalQueue } from './ApprovalQueue.tsx';
import { AuditView } from './AuditView.tsx';
import { Profiles } from './Profiles.tsx';
import type { SessionSecret } from './Profiles.tsx';
import { agentStrings } from './model.ts';
import type { AgentAction, AgentProfile, AgentsStatus, AuditEntry, AuditVerification, EnvironmentChoice, ServiceChoice } from './model.ts';

type Tab = 'approvals' | 'profiles' | 'audit';
type Reply = { ok?: boolean; problems?: string[]; reason?: string; actions?: AgentAction[]; entries?: AuditEntry[]; verification?: AuditVerification; snippet?: string; warning?: string; sessionId?: string; text?: string } | null;
const POLL_MS = 1500;

// The Agents screen (step S43): the approval queue, profiles with their sessions and the audit log. It only asks the main process;
// an action is sent when, and only when, the Approve button here is pressed with the digest the card shows.
export function AgentsDialog({ onClose, token, useAccessToken, services, environments, onNotify, onPending }: {
  onClose: () => void; token: string; useAccessToken: boolean; services: ServiceChoice[]; environments: EnvironmentChoice[];
  onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void; onPending?: (count: number) => void;
}) {
  const [tab, setTab] = useState<Tab>('approvals');
  const [status, setStatus] = useState<AgentsStatus | null>(null);
  const [actions, setActions] = useState<AgentAction[]>([]);
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [verification, setVerification] = useState<AuditVerification | null>(null);
  const [secret, setSecret] = useState<SessionSecret | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const alive = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const s = await api.mcpStatus() as AgentsStatus;
      const a = await api.listMcpActions() as Reply;
      const log = await api.mcpAudit({ limit: 100 }) as Reply;
      if (!alive.current) return;
      setStatus(s); setActions(a && a.actions ? a.actions : []); setEntries(log && log.entries ? log.entries : []); setVerification(log && log.verification ? log.verification : null); setNow(Date.now());
      onPending?.(s.pending || 0);
    } catch { /* the screen keeps what it had */ }
  }, [onPending]);

  useEffect(() => { alive.current = true; void refresh(); const timer = window.setInterval(() => { void refresh(); }, POLL_MS); return () => { alive.current = false; window.clearInterval(timer); }; }, [refresh]);

  const act = async (task: () => Promise<unknown>, done?: (reply: Reply) => void) => {
    setBusy(true);
    try {
      const reply = await task() as Reply;
      if (reply && reply.ok === false) onNotify((reply.problems && reply.problems[0]) || reply.reason || 'That did not work.', 'error');
      else done?.(reply);
    } catch { onNotify('That did not work. Try again.', 'error'); } finally { setBusy(false); void refresh(); }
  };

  const tabs = [
    { id: 'approvals' as const, label: agentStrings.tabs.approvals, count: status ? status.pending : 0 },
    { id: 'profiles' as const, label: agentStrings.tabs.profiles, count: status ? status.profiles.length : 0 },
    { id: 'audit' as const, label: agentStrings.tabs.audit },
  ];

  return (
    <Dialog title={agentStrings.title} detail={agentStrings.detail} onClose={onClose} className="agents-dialog">
      <Tabs tabs={tabs} active={tab} onSelect={setTab} label="Agents" idPrefix="agents" className="agents-tabs" />
      <div role="tabpanel" id={`agents-panel-${tab}`} aria-labelledby={`agents-tab-${tab}`} className="agents-panel">
        {tab === 'approvals' && (
          <ApprovalQueue actions={actions} busy={busy}
            onApprove={(action, typed) => { void act(() => api.approveMcpAction({ actionId: action.actionId, digest: action.digest, token, useAccessToken: useAccessToken && token !== '', confirmEnvironment: typed }), (reply) => onNotify(reply && reply.ok ? 'Sent.' : 'Not completed.', reply && reply.ok ? 'success' : 'info')); }}
            onReject={(action) => { void act(() => api.rejectMcpAction({ actionId: action.actionId }), () => onNotify('Rejected.', 'info')); }} />
        )}
        {tab === 'profiles' && status && (
          <Profiles profiles={status.profiles as AgentProfile[]} sessions={status.sessions} services={services} environments={environments} secret={secret} now={now} busy={busy}
            onSave={(profile) => { void act(() => api.saveMcpProfile({ profile }), () => onNotify('Profile saved.', 'success')); }}
            onRemove={(profile) => { void act(() => api.removeMcpProfile({ profileId: profile.id }), () => setSecret(null)); }}
            onStart={(profile) => { void act(() => api.openMcpSession({ profileId: profile.id }), (reply) => { if (reply && reply.sessionId) setSecret({ sessionId: reply.sessionId, snippet: reply.snippet || '', warning: reply.warning || '' }); }); }}
            onEnd={(sessionId) => { void act(() => api.closeMcpSession({ sessionId }), () => setSecret(null)); }}
            onCopy={(text) => { void navigator.clipboard.writeText(text).then(() => onNotify('Copied.', 'success')).catch(() => onNotify('Copy was not allowed. Select the text and copy it.', 'error')); }} />
        )}
        {tab === 'audit' && (
          <AuditView entries={entries} verification={verification}
            onExport={() => { void act(() => api.exportMcpAudit(), (reply) => {
              const url = URL.createObjectURL(new Blob([reply && reply.text ? reply.text : ''], { type: 'application/x-ndjson' }));
              const link = document.createElement('a'); link.href = url; link.download = 'reqzen-agent-audit.jsonl'; link.click(); URL.revokeObjectURL(url);
            }); }} />
        )}
      </div>
    </Dialog>
  );
}
