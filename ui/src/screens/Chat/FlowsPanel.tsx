import { useState } from 'react';
import { confirmAction } from '../../components/ConfirmDialog/index.tsx';
import type { FlowSummary } from './types.ts';

// The saved flows. Running one never sends anything: it opens a new conversation at the approval step.
export function FlowsPanel({ flows, busy, error, onRun, onRename, onDelete, onClose }: { flows: FlowSummary[]; busy: boolean; error: string; onRun: (flow: FlowSummary, values: Record<string, string>) => void; onRename: (flow: FlowSummary, name: string) => void; onDelete: (flow: FlowSummary) => void; onClose: () => void }) {
  const [running, setRunning] = useState<string>('');
  const [renaming, setRenaming] = useState<string>('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [name, setName] = useState('');
  return (
    <section className="chat-card chat-flows" aria-labelledby="chat-flows-title">
      <div className="chat-flows-head"><h3 id="chat-flows-title" tabIndex={-1} data-chat-focus>Saved flows</h3><button type="button" className="link-button" onClick={onClose}>Close</button></div>
      {error && <p className="chat-error" role="alert">{error}</p>}
      {flows.length === 0 && <p className="chat-muted">No flows yet. After an approved run, choose “Save as flow”.</p>}
      <ul className="chat-flow-list">
        {flows.map((flow) => (
          <li key={flow.id} className="chat-flow">
            {renaming === flow.id ? (
              <form onSubmit={(event) => { event.preventDefault(); onRename(flow, name); setRenaming(''); }}>
                <label>New name<input type="text" value={name} maxLength={80} autoFocus onChange={(event) => setName(event.target.value)} /></label>
                <div className="chat-actions"><button type="button" className="button button-secondary" onClick={() => setRenaming('')}>Cancel</button><button type="submit" className="button button-primary" disabled={name.trim() === ''}>Rename</button></div>
              </form>
            ) : (
              <>
                <p className="chat-flow-name"><strong>{flow.name}</strong> <span className="chat-muted">{flow.steps} step{flow.steps === 1 ? '' : 's'}</span></p>
                {running === flow.id ? (
                  <form onSubmit={(event) => { event.preventDefault(); onRun(flow, values); setRunning(''); }}>
                    {flow.parameters.map((p) => (
                      <label key={p.name} className="chat-input">{p.label || p.name}
                        <input type="text" value={values[p.name] ?? p.default} onChange={(event) => setValues({ ...values, [p.name]: event.target.value })} />
                      </label>
                    ))}
                    <div className="chat-actions"><button type="button" className="button button-secondary" onClick={() => setRunning('')}>Cancel</button><button type="submit" className="button button-primary" disabled={busy}>Review and approve</button></div>
                  </form>
                ) : (
                  <div className="chat-actions">
                    <button type="button" className="button button-primary" disabled={busy} aria-label={`Run flow ${flow.name}`} onClick={() => { setValues({}); if (flow.parameters.length === 0) onRun(flow, {}); else setRunning(flow.id); }}>Run</button>
                    <button type="button" className="button button-secondary" aria-label={`Rename flow ${flow.name}`} onClick={() => { setName(flow.name); setRenaming(flow.id); }}>Rename</button>
                    <button type="button" className="button button-secondary" aria-label={`Delete flow ${flow.name}`} onClick={() => { void confirmAction({ title: 'Delete this flow?', what: `Saved flow “${flow.name}” (${flow.steps} step${flow.steps === 1 ? '' : 's'})`, where: 'Your saved flows on this computer', consequence: 'The flow is deleted. This cannot be undone.', confirmLabel: 'Delete flow', cancelLabel: 'Keep', tone: 'destructive' }).then((yes) => { if (yes) onDelete(flow); }); }}>Delete</button>
                  </div>
                )}
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
