import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { checkRows, findOperation, formatScore, gradeClass, hasFixable, originLabel, readinessStrings, safeFileName } from './model.ts';
import type { AcceptedInfo, ReadinessReport, Suggestion } from './model.ts';

type Reply = { ok?: boolean; problems?: string[]; report?: ReadinessReport; edits?: AcceptedInfo; suggestions?: Suggestion[]; aiUsed?: boolean; note?: string; name?: string; mime?: string; content?: string };

// The Agent readiness screen (step S46). It shows scores, proposes fixes as a diff, and changes nothing until Accept is pressed.
export function ReadinessDialog({ onClose, onNotify }: { onClose: () => void; onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void }) {
  const [report, setReport] = useState<ReadinessReport | null>(null);
  const [accepted, setAccepted] = useState<AcceptedInfo>({});
  const [selected, setSelected] = useState('');
  const [service, setService] = useState('');
  const [useAi, setUseAi] = useState(false);
  const [suggestions, setSuggestions] = useState<Record<string, Suggestion>>({});
  const [busy, setBusy] = useState(false);
  const alive = useRef(true);

  const take = useCallback((reply: Reply) => { if (reply.report) { setReport(reply.report); setAccepted(reply.edits || {}); } }, []);
  const load = useCallback(async () => {
    try { const reply = await api.readinessScore() as Reply; if (alive.current) { take(reply); if (reply.ok === false) onNotify((reply.problems && reply.problems[0]) || 'Scores could not be loaded.', 'error'); } } catch { if (alive.current) onNotify('Scores could not be loaded.', 'error'); }
  }, [onNotify, take]);
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, [load]);

  const run = async (task: () => Promise<unknown>, done: (reply: Reply) => void) => {
    setBusy(true);
    try { const reply = await task() as Reply; if (reply && reply.ok === false) onNotify((reply.problems && reply.problems[0]) || 'That did not work.', 'error'); else done(reply); } catch { onNotify('That did not work. Try again.', 'error'); } finally { setBusy(false); }
  };

  const visible = report ? report.services.filter((s) => !service || s.serviceName === service) : [];
  const worst = report ? report.worst.filter((w) => !service || w.serviceName === service) : [];
  const operation = findOperation(report, selected);
  const suggestion = selected ? suggestions[selected] : undefined;

  return (
    <Dialog title={readinessStrings.title} detail={readinessStrings.detail} onClose={onClose} className="readiness-dialog">
      {!report || report.operationCount === 0 ? <p className="readiness-empty">{report ? readinessStrings.none : 'Loading…'}</p> : (
        <div className="readiness-body">
          <section className="readiness-summary" aria-label="Scores">
            <p className={`readiness-score ${gradeClass(report.grade)}`}><strong aria-label={`Overall score ${formatScore(report.overall)} out of 100`}>{formatScore(report.overall)}</strong><span>/100 · {report.grade}</span></p>
            <label>Service
              <select value={service} onChange={(e) => setService(e.target.value)}>
                <option value="">All services ({report.operationCount} operations)</option>
                {report.services.map((s) => <option key={s.serviceName} value={s.serviceName}>{s.serviceName} · {formatScore(s.score)}</option>)}
              </select>
            </label>
            <ul className="readiness-services">{visible.map((s) => <li key={s.serviceName}><span>{s.serviceName}</span><span className={`readiness-chip ${gradeClass(s.grade)}`}>{formatScore(s.score)} · {s.grade}</span></li>)}</ul>
          </section>

          <section aria-label={readinessStrings.worst}>
            <h3>{readinessStrings.worst}</h3>
            <table className="readiness-table">
              <thead><tr><th scope="col">Operation</th><th scope="col">Score</th><th scope="col">Main gap</th></tr></thead>
              <tbody>
                {worst.map((w) => (
                  <tr key={w.id} className={selected === w.id ? 'selected' : ''}>
                    <td><button type="button" className="readiness-link" aria-pressed={selected === w.id} onClick={() => setSelected(w.id)}><code>{w.method} {w.path}</code></button></td>
                    <td><span className={`readiness-chip ${gradeClass(w.grade)}`}>{formatScore(w.score)}</span></td>
                    <td>{w.topFinding || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {operation && (
            <section className="readiness-detail" aria-label={`${operation.method} ${operation.path}`}>
              <h3><code>{operation.method} {operation.path}</code> <span className={`readiness-chip ${gradeClass(operation.grade)}`}>{formatScore(operation.score)} · {operation.grade}</span></h3>
              <ul className="readiness-checks">
                {checkRows(operation).map((c) => (
                  <li key={c.key}>
                    <span>{c.label} <small>(weight {c.weight})</small></span>
                    <meter min={0} max={100} value={c.percent} aria-label={`${c.label} ${c.percent} percent`} />
                    <span>{c.percent}%{c.fixable ? '' : ' · needs a person'}</span>
                    {c.findings.length > 0 && <ul>{c.findings.map((f) => <li key={f}>{f}</li>)}</ul>}
                  </li>
                ))}
              </ul>
              <div className="readiness-actions">
                <label><input type="checkbox" checked={useAi} onChange={(e) => setUseAi(e.target.checked)} /> {readinessStrings.useAi}</label>
                <button type="button" className="button button-secondary" disabled={busy || !hasFixable(operation)}
                  onClick={() => { void run(() => api.readinessSuggest({ revisionIds: [operation.id], useAi }), (reply) => { const s = reply.suggestions && reply.suggestions[0]; setSuggestions((cur) => { const { [operation.id]: _old, ...rest } = cur; return s ? { ...rest, [operation.id]: s } : rest; }); onNotify(s ? (reply.note || 'A suggestion is ready to review.') : 'Nothing more to suggest for this operation.', 'info'); }); }}>
                  {readinessStrings.suggest}
                </button>
                {accepted[operation.id] && (
                  <button type="button" className="button button-secondary" disabled={busy}
                    onClick={() => { void run(() => api.readinessUndo({ revisionId: operation.id }), (reply) => { take(reply); setSuggestions((cur) => { const { [operation.id]: _old, ...rest } = cur; return rest; }); onNotify('Undone. The scanned text is back.', 'info'); }); }}>
                    {readinessStrings.undo}
                  </button>
                )}
              </div>
              {accepted[operation.id] && <p className="readiness-note">An accepted suggestion is applied ({accepted[operation.id].origin === 'ai' ? 'AI-written, accepted by you' : 'from the contract, accepted by you'}). Undo restores the scanned text.</p>}
              {suggestion && (
                <article className="readiness-suggestion" aria-label="Suggested change">
                  <header><strong>{originLabel(suggestion)}</strong><span>Score {formatScore(suggestion.scoreBefore)} → {formatScore(suggestion.scoreAfter)}</span></header>
                  <pre className="readiness-diff" aria-label="Changes">{suggestion.diff}</pre>
                  <div className="readiness-actions">
                    <button type="button" className="button button-primary" disabled={busy}
                      onClick={() => { void run(() => api.readinessAccept({ revisionId: operation.id, edit: { ...suggestion.edit, origin: suggestion.origin } }), (reply) => { take(reply); setSuggestions((cur) => { const { [operation.id]: _old, ...rest } = cur; return rest; }); onNotify('Accepted. The score is updated.', 'success'); }); }}>
                      {readinessStrings.accept}
                    </button>
                    <button type="button" className="button button-secondary" onClick={() => setSuggestions((cur) => { const { [operation.id]: _old, ...rest } = cur; return rest; })}>{readinessStrings.dismiss}</button>
                  </div>
                </article>
              )}
            </section>
          )}

          <section aria-label={readinessStrings.exports} className="readiness-export">
            <h3>{readinessStrings.exports}</h3>
            <p className="readiness-note">Built from the scan with your accepted suggestions. Nothing is sent anywhere.</p>
            <div className="readiness-actions">
              {([['llms', 'llms.txt'], ['tools', 'Tool definitions (JSON)'], ['openapi', 'Enriched OpenAPI']] as const).map(([kind, label]) => (
                <button key={kind} type="button" className="button button-secondary" disabled={busy}
                  onClick={() => { void run(() => api.readinessExport({ kind, serviceName: service || undefined }), (reply) => {
                    const url = URL.createObjectURL(new Blob([reply.content || ''], { type: reply.mime || 'text/plain' }));
                    const link = document.createElement('a'); link.href = url; link.download = safeFileName(reply.name || 'export.txt'); link.click();
                    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
                    onNotify(`${reply.name || 'File'} is ready and passed its check.`, 'success');
                  }); }}>{label}</button>
              ))}
            </div>
          </section>
        </div>
      )}
      <div className="dialog-actions"><button type="button" className="button button-secondary" onClick={onClose}>Close</button></div>
    </Dialog>
  );
}
