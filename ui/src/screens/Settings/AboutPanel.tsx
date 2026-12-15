import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { errorMessage, record } from '../../bridge';
import { Button } from '../../components/Button.tsx';
import { confirmAction } from '../../components/ConfirmDialog/index.tsx';
import { checkMessage, canRollback, installOffer, updatesSummary, type UpdateCheck, type UpdateStatus } from './aboutModel.ts';

type Info = { name: string; version: string; license: string; licenseText: string; noticesAvailable: boolean; releaseNotes: string; privacySummary: string; updates: UpdateStatus };

/** Settings › About: version, licence, notices, release notes, privacy summary, and manual updates with a way back (step S68). */
export function AboutPanel({ onNotify }: { onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [check, setCheck] = useState<UpdateCheck | null>(null);
  const [message, setMessage] = useState('');
  const [notices, setNotices] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = record(await api.aboutInfo());
    if (result.ok === true) { setInfo(result as unknown as Info); setStatus((result as unknown as Info).updates); }
  }, []);
  useEffect(() => { load().catch((error: unknown) => onNotify(`Could not read the version details: ${errorMessage(error)}`, 'error')); }, [load, onNotify]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try { await action(); } catch (error) { setMessage(`That did not work: ${errorMessage(error)}`); } finally { setBusy(false); }
  };
  const offer = installOffer(check);

  return (
    <section className="settings-card about-panel" aria-label="About">
      <div className="card-title-row"><div><h2>About</h2><p>Version, licence and updates.</p></div></div>
      {/* The anchored blocks always render, so search can jump to them before the details have loaded. */}
      <>
          <div data-setting-id="about.version" className="about-version">{info ? <><strong data-testid="about-name">{info.name}</strong> <span data-testid="about-version">Version {info.version}</span> <small>Licence: {info.license}</small></> : <span>Loading...</span>}</div>
          <div data-setting-id="about.privacy" className="about-privacy"><h3>Privacy</h3><p>{info?.privacySummary ?? ''}</p></div>
          <div data-setting-id="about.release-notes" className="about-notes"><h3>What is new</h3><pre>{info ? (info.releaseNotes || 'No release notes for this version.') : ''}</pre></div>
          <div data-setting-id="about.notices" className="about-notices">
            <h3>Licences</h3>
            <div className="button-row">
              <Button onClick={() => run(async () => { const r = record(await api.aboutNotices()); setNotices(r.ok === true ? String(r.text) : String(((r.problems as string[]) || [])[0] || 'No notices.')); })} disabled={busy}>Show third-party notices</Button>
            </div>
            {notices && <pre className="about-notices-text" aria-label="Third-party notices">{notices}</pre>}
          </div>
          <div data-setting-id="about.updates" className="about-updates">
            <h3>Updates</h3>
            <p role="status" aria-label="Update status">{message || updatesSummary(status)}</p>
            <label className="field">Channel
              <select aria-label="Update channel" value={status?.channel || 'stable'} disabled={busy || !status?.configured} onChange={(event) => { const channel = event.target.value; void run(async () => { await api.updateChannel({ channel }); await load(); setCheck(null); }); }}>
                <option value="stable">Stable</option><option value="beta">Beta</option>
              </select>
            </label>
            <div className="button-row">
              <Button disabled={busy || !status?.configured} onClick={() => run(async () => { const r = record(await api.updateCheck()) as unknown as UpdateCheck; setCheck(r); setMessage(checkMessage(r)); await load(); })}>Check for updates</Button>
              {offer.show && <Button variant="primary" disabled={busy} onClick={() => run(async () => {
                if (offer.needsConfirm && !(await confirmAction({ title: 'Install this major update?', what: `Version ${check?.release?.version || ''}`, where: 'This computer', consequence: 'A major update can change how Reqzen works. The installer is verified first. You can go back to the previous version afterwards.', confirmLabel: 'Install update', tone: 'caution' }))) return;
                const r = record(await api.updateApply({ confirmMajor: offer.needsConfirm }));
                setMessage(r.ok === true ? `Version ${String(r.version)} was verified and opened. Finish the installation in the window that opened.` : String(r.problem || 'The update was not installed.'));
              })}>{offer.label}</Button>}
              {canRollback(status) && <Button disabled={busy} onClick={() => run(async () => {
                if (!(await confirmAction({ title: 'Go back to the previous version?', what: 'The previous Reqzen version', where: 'This computer', consequence: 'The previous installer is verified and then opened. Your data stays where it is.', confirmLabel: 'Go back', tone: 'caution' }))) return;
                const r = record(await api.updateRollback({ confirm: true }));
                setMessage(r.ok === true ? `Version ${String(r.version)} was verified and opened. Finish the installation in the window that opened.` : String(r.problem || 'Could not go back.'));
              })}>Go back to the previous version</Button>}
            </div>
            {check?.release?.notes && <div className="about-notes"><h4>Notes for {check.release.version}</h4><pre>{check.release.notes}</pre></div>}
          </div>
      </>
    </section>
  );
}
