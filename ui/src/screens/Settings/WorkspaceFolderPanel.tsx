import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { arrayOf, errorMessage, record } from '../../bridge';
import { Button } from '../../components/Button.tsx';
import { resultError } from '../../lib/results.ts';
import { countsLine, exportLine, importLine, rescanLine, type FolderCounts, type RescanReport } from './workspaceFolderModel.ts';

interface Looked { id: string; name: string; counts: FolderCounts; newItems: { environments: number; requests: number; flows: number }; problems: string[] }

/** Settings › Data › Workspace folder: save the workspace as plain files, look at a folder, bring it in without deleting anything. */
export function WorkspaceFolderPanel({ onNotify }: { onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [blockSecrets, setBlockSecrets] = useState(false);
  const [looked, setLooked] = useState<Looked | null>(null);
  const [mode, setMode] = useState<'add' | 'update'>('add');
  const [report, setReport] = useState<RescanReport | null>(null);

  useEffect(() => {
    void api.rescanReport().then((value) => { const r = record(value); setReport(r.report ? (r.report as RescanReport) : null); }).catch(() => undefined);
  }, []);

  const guarded = async (work: () => Promise<void>) => {
    setBusy(true); setError(''); setMessage('');
    try { await work(); } catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };

  const save = () => guarded(async () => {
    const result = record(await api.exportWorkspaceFolder({ onFinding: blockSecrets ? 'block' : 'omit' }));
    if (result.cancelled) return;
    if (result.ok !== true) {
      const blocked = arrayOf<string>(result.blocked);
      throw new Error(blocked.length ? `Not saved, because these look like secrets: ${blocked.join(', ')}.` : (arrayOf<string>(result.problems)[0] || resultError(result) || 'The folder could not be saved.'));
    }
    const text = exportLine({ written: Number(result.written), unchanged: Number(result.unchanged), removed: Number(result.removed), omitted: arrayOf<string>(result.omitted) });
    setMessage(text); onNotify('Workspace folder saved.', 'success');
  });

  const look = () => guarded(async () => {
    const result = record(await api.previewWorkspaceFolder());
    if (result.cancelled) return;
    if (result.ok !== true) throw new Error(arrayOf<string>(result.problems)[0] || 'That folder is not a Reqzen workspace.');
    setLooked({ id: String(result.id), name: String(result.name), counts: result.counts as FolderCounts, newItems: result.newItems as Looked['newItems'], problems: arrayOf<string>(result.problems) });
  });

  const bringIn = () => guarded(async () => {
    if (!looked) return;
    const result = record(await api.importWorkspaceFolder({ id: looked.id, mode }));
    if (result.ok !== true) throw new Error(arrayOf<string>(result.problems)[0] || 'Nothing was imported.');
    const o = record(result.overrides);
    setMessage(importLine({ added: Number(result.added), updated: Number(result.updated), skipped: Number(result.skipped), overrides: { applied: Number(o.applied) || 0, notInCatalog: Number(o.notInCatalog) || 0 } }));
    setLooked(null); onNotify('Workspace folder imported.', 'success');
  });

  return (
    <section className="settings-card" data-setting-id="data.workspace-folder">
      <div className="card-title-row"><div><h2>Workspace folder</h2><p>Keep your environments, variables, requests, flows and your edits to scanned APIs as plain files you can put in git. Secrets are never written.</p></div></div>
      {error && <p className="field-error" role="alert">{error}</p>}
      {message && <p className="field-hint" role="status">{message}</p>}
      <div className="history-settings-panel">
        <div><h3>Save to a folder</h3><p>Only files Reqzen wrote are ever changed or removed. Saving again with no changes writes nothing.</p></div>
        <label className="toggle-row"><input type="checkbox" checked={blockSecrets} onChange={(event) => setBlockSecrets(event.target.checked)} /> Refuse to save if anything looks like a secret</label>
        <div className="button-row"><Button type="button" disabled={busy} onClick={() => void save()}>Save workspace to a folder…</Button></div>
      </div>
      <div className="history-settings-panel" data-setting-id="data.workspace-import">
        <div><h3>Bring in a folder</h3><p>Look first. Nothing is changed until you choose Import, and nothing is ever deleted.</p></div>
        <div className="button-row"><Button type="button" variant="secondary" disabled={busy} onClick={() => void look()}>Look at a folder…</Button></div>
        {looked && (
          <div role="group" aria-label="Folder contents">
            <p><strong>{looked.name}</strong>: {countsLine(looked.counts)}. New here: {looked.newItems.environments} environments, {looked.newItems.requests} requests, {looked.newItems.flows} flows.</p>
            {looked.problems.map((problem) => <p className="field-error" key={problem}>{problem}</p>)}
            <label className="toggle-row"><input type="radio" name="workspace-import-mode" checked={mode === 'add'} onChange={() => setMode('add')} /> Add what is new, keep what I have</label>
            <label className="toggle-row"><input type="radio" name="workspace-import-mode" checked={mode === 'update'} onChange={() => setMode('update')} /> Update items that are in both from the folder</label>
            <div className="button-row"><Button type="button" disabled={busy} onClick={() => void bringIn()}>Import</Button><Button type="button" variant="secondary" disabled={busy} onClick={() => setLooked(null)}>Cancel</Button></div>
          </div>
        )}
      </div>
      <div className="history-settings-panel" data-setting-id="data.rescan-report">
        <div><h3>Last rescan</h3><p>{rescanLine(report)}</p></div>
      </div>
    </section>
  );
}
