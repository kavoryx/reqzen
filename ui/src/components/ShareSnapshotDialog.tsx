// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import type { Service } from '../types/api.ts';
import type { Environment, TokenType, Variable } from '../types/workspace.ts';
import { Button } from './Button.tsx';
import { Dialog } from './Dialog.tsx';
import { useState } from 'react';

export function ShareSnapshotDialog({ services, environments, tokenTypes, variables, defaultEnvironmentId, onExport, onClose }: {
  services: Service[];
  environments: Environment[];
  tokenTypes: TokenType[];
  variables: Variable[];
  defaultEnvironmentId: string;
  onExport: (selection: Record<string, unknown>) => Promise<boolean>;
  onClose: () => void;
}) {
  const [serviceIds, setServiceIds] = useState(services.map((item) => item.serviceId));
  const [environmentIds, setEnvironmentIds] = useState<string[]>([]);
  const [typeIds, setTypeIds] = useState<string[]>([]);
  const [variableIds, setVariableIds] = useState<string[]>([]);
  const [includeVariableValues, setIncludeVariableValues] = useState(false);
  const [includeTokenSecrets, setIncludeTokenSecrets] = useState(false);
  const [busy, setBusy] = useState(false);
  const toggle = (id: string, values: string[], set: (ids: string[]) => void) =>
    set(values.includes(id) ? values.filter((value) => value !== id) : [...values, id]);
  const group = (title: string, items: Array<{ id: string; label: string }>, selected: string[], set: (ids: string[]) => void, disabled = false) => (
    <fieldset className="share-group" disabled={disabled}>
      <legend>{title}</legend>
      {items.length > 0 ? <>
        <div className="share-select-actions"><button type="button" className="text-button" onClick={() => set(items.map((item) => item.id))}>Select all</button><button type="button" className="text-button" onClick={() => set([])}>Clear</button></div>
        <div className="share-items">{items.map((item) => <label key={item.id}><input type="checkbox" checked={selected.includes(item.id)} onChange={() => toggle(item.id, selected, set)} /> {item.label}</label>)}</div>
      </> : <small>None available.</small>}
    </fieldset>
  );
  return (
    <Dialog title="Export snapshot" detail="Choose what to share. Nothing is sent to another service by Reqzen." onClose={onClose} className="wide-dialog">
      <form className="dialog-form" onSubmit={(event) => {
        event.preventDefault();
        setBusy(true);
        void onExport({ share: true, format: 'json', services: serviceIds, environments: environmentIds, tokenTypes: typeIds, variables: variableIds, defaultEnvironmentId, includeVariableValues, includeTokenSecrets })
          .then((ok) => { if (ok) onClose(); })
          .finally(() => setBusy(false));
      }}>
        {group('Services and APIs', services.map((item) => ({ id: item.serviceId, label: item.name })), serviceIds, setServiceIds)}
        {group('Environments', environments.map((item) => ({ id: item.environmentId || item.id || '', label: `${item.name}${item.production ? ' · Production' : ''}` })).filter((item) => item.id), environmentIds, setEnvironmentIds)}
        {group('Token types', tokenTypes.map((item) => ({ id: item.id, label: item.name })), typeIds, setTypeIds)}
        {tokenTypes.some((item) => typeIds.includes(item.id) && item.mode === 'api') && <p className="privacy-note">API-based token types can be shared, but must be reconfigured as token requests to generate tokens in this workspace.</p>}
        <label className="check-row"><input type="checkbox" checked={includeTokenSecrets} onChange={(event) => setIncludeTokenSecrets(event.target.checked)} /><span><strong>Include token request credentials and data</strong><small>Includes Basic credentials, URL credentials and query, headers and request bodies. Without this, those parts are removed and recipients may need to reconfigure the request.</small></span></label>
        <label className="check-row"><input type="checkbox" checked={includeVariableValues} onChange={(event) => { setIncludeVariableValues(event.target.checked); if (!event.target.checked) setVariableIds([]); }} /><span><strong>Include variable values</strong><small>Variable values may contain secrets. Environment-specific values are exported only for selected environments.</small></span></label>
        {group('Variables', variables.map((item) => ({ id: item.id, label: item.name })), variableIds, setVariableIds, !includeVariableValues)}
        <p className="privacy-note">Snapshots may contain sensitive API details and environment addresses. Review the file before sharing. Session access tokens are never included.</p>
        <div className="dialog-actions"><Button type="button" onClick={onClose} disabled={busy}>Cancel</Button><Button variant="primary" type="submit" disabled={busy || serviceIds.length === 0}>{busy ? 'Exporting…' : 'Export snapshot'}</Button></div>
      </form>
    </Dialog>
  );
}
