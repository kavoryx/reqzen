// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import { api } from '../../api/client';
import { arrayOf, errorMessage, record } from '../../bridge';
import { MethodBadge } from '../../components/Badge.tsx';
import { Button } from '../../components/Button.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { Field } from '../../components/Field.tsx';
import { resultError } from '../../lib/results.ts';
import type { MergeRow, WorkspaceSnapshot } from '../../types/workspace.ts';
import { useState } from 'react';

export function SnapshotMergeDialog({
  snapshots,
  initialDestinationId,
  onClose,
  onMerged,
}: {
  snapshots: WorkspaceSnapshot[];
  initialDestinationId: string;
  onClose: () => void;
  onMerged: (destinationId: string) => Promise<void>;
}) {
  const [sourceId, setSourceId] = useState('');
  const [destinationId, setDestinationId] = useState(initialDestinationId);
  const [strategy, setStrategy] = useState<'all' | 'differences' | 'selected'>('differences');
  const [rows, setRows] = useState<MergeRow[]>([]);
  const [actions, setActions] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const applyStrategy = (next: typeof strategy, compared: MergeRow[] = rows) => {
    setStrategy(next);
    setActions(Object.fromEntries(compared.map((row) => [row.index,
      row.category === 'new' && next !== 'selected' ? 'add'
        : row.category === 'changed' && next === 'all' ? 'update' : 'skip',
    ])));
  };
  const compare = async () => {
    setBusy(true);
    setError('');
    setRows([]);
    try {
      const result = record(await api.compareSnapshots({ sourceId, destinationId }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      const compared = arrayOf<MergeRow>(result.results);
      setRows(compared);
      applyStrategy(strategy, compared);
    } catch (caught) {
      setError(errorMessage(caught));
    } finally {
      setBusy(false);
    }
  };
  const selectedCount = Object.values(actions).filter((action) => action !== 'skip').length;
  const merge = async () => {
    setBusy(true);
    setError('');
    try {
      const result = record(await api.mergeSnapshots({
        sourceId,
        destinationId,
        actions: rows.map((row) => ({ index: row.index, action: actions[row.index] || 'skip' })),
      }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      await onMerged(destinationId);
    } catch (caught) {
      setError(errorMessage(caught));
      setBusy(false);
    }
  };
  const categories = ['new', 'existing', 'changed', 'collision'];
  return (
    <Dialog title="Merge snapshots" detail="Compare APIs, review every add or update, then commit to the destination. The source remains unchanged." onClose={busy ? () => {} : onClose} className="wide-dialog">
      <div className="snapshot-merge">
        <div className="form-grid">
          <Field label="Source snapshot">
            <select value={sourceId} disabled={busy} onChange={(event) => { setSourceId(event.target.value); setRows([]); }}>
              <option value="">Choose source</option>
              {snapshots.map((item) => <option value={item.id} key={item.id} disabled={item.id === destinationId}>{item.name}</option>)}
            </select>
          </Field>
          <Field label="Destination snapshot">
            <select value={destinationId} disabled={busy} onChange={(event) => { setDestinationId(event.target.value); setRows([]); }}>
              <option value="">Choose destination</option>
              {snapshots.map((item) => <option value={item.id} key={item.id} disabled={item.id === sourceId}>{item.name}</option>)}
            </select>
          </Field>
        </div>
        <div className="merge-strategies" role="radiogroup" aria-label="Merge strategy">
          {([
            ['differences', 'Merge only differences', 'Add APIs missing from the destination.'],
            ['all', 'Merge all', 'Add missing APIs and explicitly update changed definitions.'],
            ['selected', 'Select APIs', 'Choose Add, Update, or Skip for each result.'],
          ] as const).map(([id, title, description]) => (
            <button type="button" role="radio" aria-checked={strategy === id} className={strategy === id ? 'selected' : ''} key={id} onClick={() => applyStrategy(id)}>
              <strong>{title}</strong><small>{description}</small>
            </button>
          ))}
        </div>
        <div className="button-row">
          <Button disabled={!sourceId || !destinationId || sourceId === destinationId || busy} onClick={() => { void compare(); }}>{busy && rows.length === 0 ? 'Comparing…' : 'Compare APIs'}</Button>
        </div>
        {error && <p className="field-error" role="alert">{error}</p>}
        {rows.length > 0 && (
          <div className="merge-review">
            <div className="merge-counts">
              {categories.map((category) => <span key={category}><b>{rows.filter((row) => row.category === category).length}</b>{category}</span>)}
              <span><b>{selectedCount}</b>selected</span>
            </div>
            <div className="merge-table" role="table" aria-label="Snapshot API comparison">
              {rows.map((row) => (
                <div className="merge-row" role="row" key={`${row.key}-${row.index}`}>
                  <MethodBadge method={row.identity.method} />
                  <code>{row.identity.path}</code>
                  <span>{row.identity.serviceName}</span>
                  <span className={`merge-category ${row.category}`}>{row.category}</span>
                  <select
                    aria-label={`Action for ${row.identity.method} ${row.identity.path}`}
                    value={actions[row.index] || 'skip'}
                    disabled={strategy !== 'selected' || row.category === 'existing' || row.category === 'collision'}
                    onChange={(event) => setActions((current) => ({ ...current, [row.index]: event.target.value }))}
                  >
                    <option value="skip">Skip</option>
                    {row.category === 'new' && <option value="add">Add</option>}
                    {row.category === 'changed' && <option value="update">Update</option>}
                  </select>
                </div>
              ))}
            </div>
            <p className="privacy-note">Changed APIs are never overwritten silently. Collisions must be resolved in the source or destination before merging.</p>
          </div>
        )}
        <div className="dialog-actions">
          <Button disabled={busy} onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={busy || rows.length === 0 || selectedCount === 0} onClick={() => { void merge(); }}>
            {busy ? 'Merging…' : `Merge ${selectedCount} change${selectedCount === 1 ? '' : 's'}`}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
