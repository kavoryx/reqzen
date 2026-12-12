// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import { fieldId, moveApiField } from '../lib/snapshot.ts';
import { Icon } from './Icon/index.tsx';
import type { ApiFieldDefinition, CustomFieldDefinition, Operation,  } from '../types/api.ts';
import { Button } from './Button.tsx';
import { Dialog } from './Dialog.tsx';
import { Field } from './Field.tsx';
import { useState } from 'react';

export function CustomFieldDialog({ initial, onSave, onClose }: {
  initial: ApiFieldDefinition[];
  onSave: (definitions: CustomFieldDefinition[], fields: ApiFieldDefinition[]) => Promise<boolean>;
  onClose: () => void;
}) {
  const [fields, setFields] = useState(initial);
  const [key, setKey] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [draggedField, setDraggedField] = useState('');
  const add = () => {
    const name = key.trim();
    const title = label.trim();
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,39}$/.test(name) || Object.prototype.hasOwnProperty.call(Object.prototype, name) || !title || title.length > 60) {
      setError('Use a key starting with a letter (letters, digits, _ or -, up to 40 characters) and a label up to 60 characters.');
      return;
    }
    if (fields.some((field) => field.key.toLowerCase() === name.toLowerCase())) {
      setError('That field key already exists.');
      return;
    }
    setFields([...fields, { kind: 'custom', key: name, label: title, visible: true }]);
    setKey('');
    setLabel('');
    setError('');
  };
  return (
    <Dialog title="Configure API fields" detail="Rename, show, hide, or drag every catalog field to arrange the column order." onClose={onClose} className="wide-dialog">
      <div className="custom-fields-list">{fields.map((field, index) => (
        <div
          className={`custom-field-row ${draggedField === fieldId(field) ? 'dragging' : ''}`}
          key={fieldId(field)}
          draggable
          onDragStart={(event) => {
            const id = fieldId(field);
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData('text/plain', id);
            setDraggedField(id);
          }}
          onDragEnd={() => setDraggedField('')}
          onDragOver={(event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
          }}
          onDrop={(event) => {
            event.preventDefault();
            const source = event.dataTransfer.getData('text/plain') || draggedField;
            setFields((current) => moveApiField(current, source, fieldId(field)));
            setDraggedField('');
          }}
        >
          <span className="field-drag-handle" aria-hidden="true" title="Drag to reorder"><Icon name="arrows-vertical" /></span>
          <div><label>Label <input aria-label={`Label for ${field.key}`} maxLength={60} value={field.label} onChange={(event) => setFields(fields.map((entry, i) => i === index ? { ...entry, label: event.target.value } : entry))} /></label><small>{field.kind === 'custom' ? 'Custom' : 'Snapshot property'} · {field.key}</small></div>
          <label><input type="checkbox" checked={field.visible} onChange={(event) => setFields(fields.map((entry, i) => i === index ? { ...entry, visible: event.target.checked } : entry))} /> Show column</label>
          <div className="field-order-actions">
            <button type="button" aria-label={`Move ${field.label} earlier`} title="Move earlier" disabled={index === 0} onClick={() => setFields(moveApiField(fields, fieldId(field), fieldId(fields[index - 1])))}>←</button>
            <button type="button" aria-label={`Move ${field.label} later`} title="Move later" disabled={index === fields.length - 1} onClick={() => setFields(moveApiField(fields, fieldId(field), fieldId(fields[index + 1])))}>→</button>
          </div>
          {field.kind === 'custom' && <Button type="button" onClick={() => setFields(fields.filter((entry) => !(entry.kind === field.kind && entry.key === field.key)))}>Remove</Button>}
        </div>
      ))}</div>
      <p className="privacy-note">Snapshot properties can be hidden but not deleted. Removing a custom field also removes its values from every API. The configuration is included in exported snapshots.</p>
      <div className="form-grid">
        <Field label="Field key"><input value={key} onChange={(event) => setKey(event.target.value)} placeholder="owner" /></Field>
        <Field label="Field label"><input value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Team owner" /></Field>
      </div>
      {error && <p className="field-error" role="alert">{error}</p>}
      <Button type="button" disabled={fields.filter((field) => field.kind === 'custom').length >= 12} onClick={add}>Add custom field</Button>
      <div className="dialog-actions"><Button type="button" onClick={onClose} disabled={busy}>Cancel</Button><Button type="button" variant="primary" disabled={busy} onClick={() => {
        setBusy(true);
        const definitions = fields.filter((field) => field.kind === 'custom').map((field) => ({
          key: field.key, label: field.label, visible: field.visible,
        }));
        const normalizedFields = fields.map((field) => ({ ...field, label: field.label.trim() }));
        void onSave(definitions, normalizedFields).then((ok) => { if (ok) onClose(); }).finally(() => setBusy(false));
      }}>Save fields</Button></div>
    </Dialog>
  );
}

export function OperationCustomFields({ operation, definitions, onSave }: {
  operation: Operation;
  definitions: CustomFieldDefinition[];
  onSave: (values: Record<string, string>) => Promise<boolean>;
}) {
  const [values, setValues] = useState<Record<string, string>>(operation.customFields || {});
  const [busy, setBusy] = useState(false);
  if (!definitions.length) return null;
  return <details className="token-generator custom-api-fields">
    <summary><span><strong>Custom API fields</strong><small>Optional metadata saved with this snapshot. Do not enter secrets.</small></span><span aria-hidden="true"><Icon name="chevron-down" /></span></summary>
    <div className="custom-api-fields-body">
      {definitions.map((field) => <Field key={field.key} label={field.label}><input maxLength={1000} value={values[field.key] || ''} onChange={(event) => setValues({ ...values, [field.key]: event.target.value })} /></Field>)}
      <Button type="button" disabled={busy} onClick={() => { setBusy(true); void onSave(values).finally(() => setBusy(false)); }}>{busy ? 'Saving…' : 'Save API fields'}</Button>
    </div>
  </details>;
}
