import { useCallback, useEffect, useState } from 'react';
import { confirmAction } from '../../components/ConfirmDialog/index.tsx';
import { api } from '../../api/client';
import { arrayOf, errorMessage, record } from '../../bridge';
import { Button } from '../../components/Button.tsx';
import { resultError } from '../../lib/results.ts';
import { WorkspaceFolderPanel } from './WorkspaceFolderPanel.tsx';
import { ProfilesPanel } from './ProfilesPanel.tsx';

interface Backup { id: string; kind: string; modified: number; size: number }
interface Store { name: string; label: string; exists: boolean; backups: Backup[] }
interface StorageEvent { time: string; type: string; file: string; detail: string }

const KIND_LABEL: Record<string, string> = { previous: 'Previous version', daily: 'Daily copy', named: 'Saved snapshot' };

function size(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** Settings › Data: backups per store, restore, reset, and recent storage events. Store names only; no file paths. */
export function DataPanel({ onNotify }: { onNotify: (message: string, severity?: 'success' | 'error' | 'info') => void }) {
  const [stores, setStores] = useState<Store[]>([]);
  const [events, setEvents] = useState<StorageEvent[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const apply = useCallback((value: unknown) => {
    const result = record(value);
    const problem = resultError(result);
    if (problem) throw new Error(problem);
    setStores(arrayOf<Store>(result.stores));
    setEvents(arrayOf<StorageEvent>(result.events));
  }, []);

  const refresh = useCallback(async () => {
    setBusy(true);
    setError('');
    try { apply(await api.listStorage()); } catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  }, [apply]);

  useEffect(() => { void refresh(); }, [refresh]);

  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError('');
    try { apply(await action()); onNotify(done, 'success'); } catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };

  return (
    <>
    <WorkspaceFolderPanel onNotify={onNotify} />
    <ProfilesPanel onNotify={onNotify} />
    <section className="settings-card">
      <div className="card-title-row"><div><h2>Data</h2><p>Backups of the files Reqzen keeps on this computer. Restoring or resetting first keeps a copy of the current data.</p></div><Button type="button" onClick={() => { void refresh(); }} disabled={busy}>Refresh</Button></div>
      {error && <p className="field-error" role="alert">{error}</p>}
      <div className="data-store-list" data-setting-id="data.backups">
        {stores.map((store) => (
          <div className="history-settings-panel" key={store.name}>
            <div><h3>{store.label}</h3><p>{store.exists ? 'Saved on this computer.' : 'Not saved yet. Defaults are in use.'}</p></div>
            {store.backups.length === 0 ? <p className="field-hint">No backups yet.</p> : store.backups.map((backup) => (
              <div className="variable-row" key={backup.id}>
                <span>{KIND_LABEL[backup.kind] || backup.kind} · {new Date(backup.modified).toLocaleString()} · {size(backup.size)}</span>
                <button type="button" className="text-button" data-setting-id="data.restore" disabled={busy} onClick={() => {
                  void confirmAction({ title: 'Restore this version?', what: `${store.label}: the ${(KIND_LABEL[backup.kind] || backup.kind).toLowerCase()} from ${new Date(backup.modified).toLocaleString()}`, where: 'This computer', consequence: 'The current data is replaced by this copy. A copy of the current data is kept first.', confirmLabel: 'Restore this version', tone: 'destructive' }).then((yes) => {
                    if (yes) void run(() => api.restoreStorage(store.name, backup.id), `${store.label} restored.`);
                  });
                }}>Restore…</button>
              </div>
            ))}
            <div className="button-row">
              <Button type="button" variant="danger" data-setting-id="data.reset" disabled={busy || !store.exists} onClick={() => {
                void confirmAction({ title: 'Reset to defaults?', what: `${store.label}`, where: 'This computer', consequence: 'The saved data is replaced by the defaults. A copy of the current data is kept first.', confirmLabel: `Reset ${store.label.toLowerCase()}`, tone: 'destructive' }).then((yes) => {
                  if (yes) void run(() => api.resetStorage(store.name), `${store.label} reset to defaults.`);
                });
              }}>Reset to defaults…</Button>
            </div>
          </div>
        ))}
      </div>
      <div className="history-settings-panel" data-setting-id="data.events">
        <div><h3>Recent storage events</h3><p>Recoveries, restores and resets since Reqzen started.</p></div>
        {events.length === 0 ? <p className="field-hint">Nothing to report.</p> : events.map((event, index) => (
          <div className="variable-row" key={`${event.time}-${index}`}><code>{event.file}</code><span>{event.type}{event.detail ? ` · ${event.detail}` : ''} · {new Date(event.time).toLocaleTimeString()}</span></div>
        ))}
      </div>
    </section>
    </>
  );
}
