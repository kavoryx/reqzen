// Opt-in, local-only activation counters (step S42, Settings > Privacy). Off until the user turns them on. They keep only the time of the first
// step of each kind and the way the user started; nothing leaves the computer. The user can view, copy, download and clear them here.
import { useEffect, useState } from 'react';
import { api } from '../../api/client.ts';

interface CounterView { enabled: boolean; enabledAt: string | null; path: string | null; secondsToFirstCall: number | null; secondsToFirstAiMessage: number | null; steps: Record<string, string> }
const off: CounterView = { enabled: false, enabledAt: null, path: null, secondsToFirstCall: null, secondsToFirstAiMessage: null, steps: {} };
const STEP_LABELS: Record<string, string> = { scan: 'Opened or scanned a catalog', environment: 'Chose an environment', call: 'First successful call', save: 'Saved an API', ask: 'First chat message' };
const PATH_LABELS: Record<string, string> = { sample: 'Sample workspace', scan: 'Scanned a folder', open: 'Opened a snapshot', github: 'Scanned from GitHub', ask: 'Asked in the bar', drop: 'Dropped a file' };

export function ActivationCounters({ onChanged, onNotify }: { onChanged?: (view: Record<string, unknown>) => void; onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void }) {
  const [view, setView] = useState<CounterView>(off);
  const [busy, setBusy] = useState(false);
  const apply = (result: unknown) => {
    const next = { ...off, ...(result as Partial<CounterView>) };
    setView(next);
    onChanged?.({ ...next });
  };
  useEffect(() => { void api.getActivation().then(apply).catch(() => undefined); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const json = JSON.stringify({ activationCounters: { enabledAt: view.enabledAt, startedWith: view.path, secondsToFirstCall: view.secondsToFirstCall, secondsToFirstAiMessage: view.secondsToFirstAiMessage, firstTimes: view.steps } }, null, 2);
  const run = async (task: () => Promise<unknown>) => { setBusy(true); try { apply(await task()); } catch { onNotify('That did not work. Try again.', 'error'); } finally { setBusy(false); } };

  return (
    <div className="history-settings-panel activation-settings">
      <div className="card-title-row"><div><h3>Activation counters</h3><p>Optional. Count how long your first steps take, to see how Reqzen works for you. Only times and the way you started are kept, here on this computer. Nothing is sent anywhere.</p></div></div>
      <label data-setting-id="privacy.activation-counters" className="check-row">
        <input type="checkbox" checked={view.enabled} disabled={busy} onChange={(event) => { void run(() => api.setActivationEnabled({ enabled: event.target.checked })); }} />
        <span><strong>Count my first steps</strong><small>Off by default. Turning it off deletes what was kept.</small></span>
      </label>
      {view.enabled && (
        <div data-setting-id="privacy.activation-export" className="activation-data">
          <dl className="activation-list">
            <div><dt>Started with</dt><dd>{view.path ? PATH_LABELS[view.path] || view.path : 'Not yet'}</dd></div>
            <div><dt>Seconds to first successful call</dt><dd>{view.secondsToFirstCall === null ? 'Not yet' : view.secondsToFirstCall}</dd></div>
            <div><dt>Seconds to first chat message</dt><dd>{view.secondsToFirstAiMessage === null ? 'Not yet' : view.secondsToFirstAiMessage}</dd></div>
            {Object.entries(view.steps).map(([name, at]) => <div key={name}><dt>{STEP_LABELS[name] || name}</dt><dd>{at}</dd></div>)}
          </dl>
          <div className="button-row">
            <button type="button" className="button button-secondary" onClick={() => { void navigator.clipboard.writeText(json).then(() => onNotify('Copied.', 'success')).catch(() => onNotify('Copy was not allowed here.', 'error')); }}>Copy as JSON</button>
            <button type="button" className="button button-secondary" onClick={() => {
              const url = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
              const link = document.createElement('a');
              link.href = url; link.download = 'reqzen-activation-counters.json'; link.click();
              URL.revokeObjectURL(url);
            }}>Download JSON</button>
            <button type="button" className="button button-secondary" disabled={busy} onClick={() => { void run(() => api.clearActivation()); }}>Clear</button>
          </div>
        </div>
      )}
    </div>
  );
}
