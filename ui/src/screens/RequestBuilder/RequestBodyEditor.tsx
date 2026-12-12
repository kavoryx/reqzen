// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import { api } from '../../api/client';
import { Icon } from '../../components/Icon/index.tsx';
import { arrayOf, errorMessage, record } from '../../bridge';
import { Button } from '../../components/Button.tsx';
import { Field } from '../../components/Field.tsx';
import { prettyXml } from '../../lib/format.ts';
import { bodyMediaTypesForOperation, customRequestContentType, effectiveBodyMediaType, emptyRequestBody, formatForMediaType, mediaTypeBase, mediaTypeForFormat, parseCustomRequestHeaders, schemaExample } from '../../lib/requestBody.ts';
import type { Operation } from '../../types/api.ts';
import type { RequestBodyDefinition, RequestBodyFormat, RequestBodyMode } from '../../types/request.ts';

export function RequestBodyEditor({
  method,
  operation,
  body,
  onChange,
  headers = '',
  onError,
  compact = false,
}: {
  method: string;
  operation?: Operation;
  body: RequestBodyDefinition;
  onChange: (body: RequestBodyDefinition) => void;
  headers?: string;
  onError?: (message: string) => void;
  compact?: boolean;
}) {
  const contract = bodyMediaTypesForOperation(operation);
  const explicitMediaType = customRequestContentType(parseCustomRequestHeaders(headers));
  const bodyMediaType = effectiveBodyMediaType(body);
  const effectiveMediaType = explicitMediaType || bodyMediaType;
  const jsonProblem = body.mode === 'raw' && body.format === 'json' && body.value.trim()
    ? (() => { try { JSON.parse(body.value); return ''; } catch (error) { return errorMessage(error); } })()
    : '';
  const xmlProblem = body.mode === 'raw' && body.format === 'xml' && body.value.trim()
    && new DOMParser().parseFromString(body.value, 'application/xml').querySelector('parsererror')
    ? 'Enter valid XML.' : '';
  const requiredProblem = contract.required && body.mode === 'none'
    ? 'This operation declares a required request body.'
    : '';
  const unsupportedWarning = effectiveMediaType && contract.mediaTypes.length
    && !contract.mediaTypes.includes(effectiveMediaType) && !(effectiveMediaType === 'multipart/form-data'
      && contract.mediaTypes.some((type) => type.startsWith('multipart/')))
    ? `The contract does not list ${effectiveMediaType}.`
    : '';
  const mismatchWarning = explicitMediaType && bodyMediaType && mediaTypeBase(explicitMediaType) !== mediaTypeBase(bodyMediaType)
    ? `The explicit header is ${explicitMediaType}, while this body serializes as ${bodyMediaType}.`
    : '';
  const setMode = (mode: RequestBodyMode) => {
    if (mode === body.mode) return;
    const preferred = contract.recommendedMediaType;
    if (mode === 'none') onChange(emptyRequestBody());
    else if (mode === 'raw') {
      const rawMediaType = preferred
        && !preferred.includes('form-data')
        && preferred !== 'application/x-www-form-urlencoded'
        && preferred !== 'application/octet-stream'
        ? preferred : mediaTypeForFormat(body.format, body.mediaType) || 'application/json';
      onChange({
        ...body,
        mode,
        format: formatForMediaType(rawMediaType),
        mediaType: rawMediaType,
        file: null,
      });
    }
    else if (mode === 'form-urlencoded') onChange({ ...body, mode, mediaType: 'application/x-www-form-urlencoded', fields: body.fields.length ? body.fields : [{ key: '', value: '', enabled: true }] });
    else if (mode === 'multipart') onChange({
      ...body,
      mode,
      mediaType: preferred?.startsWith('multipart/') ? preferred : 'multipart/form-data',
      multipartFields: body.multipartFields.length ? body.multipartFields : [{ kind: 'text', key: '', value: '', enabled: true }],
    });
    else if (mode === 'binary') onChange({ ...body, mode, mediaType: body.mediaType === 'application/octet-stream' ? body.mediaType : 'application/octet-stream', file: null });
    else onChange({ ...body, mode, mediaType: 'application/json', query: body.query, variables: body.variables || '{}' });
  };
  const chooseFile = async (index: number | null) => {
    const result = record(await api.pickRequestFile());
    if (result.ok !== true) {
      if (result.cancelled !== true) throw new Error(arrayOf<string>(result.problems)[0] || 'The file could not be selected.');
      return;
    }
    const file = {
      id: String(result.id || ''),
      name: String(result.name || ''),
      size: Number(result.size || 0),
      contentType: String(result.contentType || 'application/octet-stream'),
    };
    if (index === null) onChange({ ...body, file, mediaType: file.contentType });
    else onChange({
      ...body,
      multipartFields: body.multipartFields.map((field, fieldIndex) =>
        fieldIndex === index ? { ...field, kind: 'file', file, value: '' } : field),
    });
  };
  return (
    <section className={`request-body-editor${compact ? ' compact' : ''}`} aria-label="Request body">
      <div className="request-body-editor-head">
        <div><strong>Request body</strong><small>{contract.required ? 'Required by this operation.' : ['POST', 'PUT', 'PATCH'].includes(method) ? 'Choose how this request is serialized.' : method === 'DELETE' ? 'No body is sent unless you add one.' : 'This method normally has no body.'}</small></div>
        <span className={`body-contract-status${requiredProblem || jsonProblem || xmlProblem ? ' invalid' : ''}`}>{effectiveMediaType || 'No body'}</span>
      </div>
      <div className="request-body-mode-grid">
        <Field label="Body type">
          <select value={body.mode} onChange={(event) => setMode(event.target.value as RequestBodyMode)}>
            <option value="none">None</option>
            <option value="raw">Raw</option>
            <option value="form-urlencoded">Form fields</option>
            <option value="multipart">Multipart</option>
            <option value="binary">Binary file</option>
            <option value="graphql">GraphQL</option>
          </select>
        </Field>
        {body.mode === 'raw' && (
          <Field label="Format">
            <select value={body.format} onChange={(event) => {
              const format = event.target.value as RequestBodyFormat;
              onChange({ ...body, format, mediaType: mediaTypeForFormat(format, body.mediaType) });
            }}>
              <option value="json">JSON</option>
              <option value="xml">XML</option>
              <option value="text">Text</option>
              <option value="javascript">JavaScript</option>
              <option value="html">HTML</option>
              <option value="custom">Custom</option>
            </select>
          </Field>
        )}
        {body.mode !== 'none' && body.mode !== 'form-urlencoded' && body.mode !== 'graphql' && (
          <Field label="Content-Type" hint={contract.mediaTypes.length ? `Declared: ${contract.mediaTypes.join(', ')}` : undefined}>
            {contract.mediaTypes.length > 1 ? (
              <select value={body.mediaType} onChange={(event) => onChange({ ...body, mediaType: event.target.value, format: formatForMediaType(event.target.value) })}>
                {contract.mediaTypes.map((mediaType) => <option key={mediaType} value={mediaType}>{mediaType}</option>)}
                {!contract.mediaTypes.includes(body.mediaType) && body.mediaType && <option value={body.mediaType}>{body.mediaType} (custom)</option>}
              </select>
            ) : <input value={body.mediaType} onChange={(event) => onChange({ ...body, mediaType: event.target.value })} placeholder="application/json" />}
          </Field>
        )}
      </div>
      {requiredProblem && <p className="field-error">{requiredProblem}</p>}
      {unsupportedWarning && <p className="body-warning">{unsupportedWarning}</p>}
      {mismatchWarning && <p className="body-warning">{mismatchWarning}</p>}
      {body.mode === 'raw' && (
        <>
          <div className="body-editor-toolbar">
            {body.format === 'json' && <Button type="button" disabled={!body.value.trim() || !!jsonProblem} onClick={() => onChange({ ...body, value: JSON.stringify(JSON.parse(body.value), null, 2) })}>Format JSON</Button>}
            {body.format === 'xml' && <Button type="button" disabled={!body.value.trim() || !!xmlProblem} onClick={() => onChange({ ...body, value: prettyXml(body.value) || body.value })}>Format XML</Button>}
            {contract.schema !== undefined && <Button type="button" onClick={() => onChange({ ...body, value: JSON.stringify(schemaExample(contract.schema), null, 2) })}>Generate example</Button>}
          </div>
          <textarea className="code-editor request-body-textarea" rows={8} spellCheck={false} value={body.value} onChange={(event) => onChange({ ...body, value: event.target.value })} placeholder={body.format === 'json' ? '{\n  \"example\": true\n}' : 'Enter the request body'} />
          {jsonProblem && <p className="field-error">{jsonProblem}</p>}
          {xmlProblem && <p className="field-error">{xmlProblem}</p>}
        </>
      )}
      {body.mode === 'form-urlencoded' && (
        <div className="body-fields-editor">
          {body.fields.map((field, index) => <div className="body-field-row" key={`form-${index}`}>
            <input type="checkbox" aria-label={`Enable ${field.key || `field ${index + 1}`}`} checked={field.enabled} onChange={(event) => onChange({ ...body, fields: body.fields.map((item, itemIndex) => itemIndex === index ? { ...item, enabled: event.target.checked } : item) })} />
            <input aria-label="Field name" value={field.key} onChange={(event) => onChange({ ...body, fields: body.fields.map((item, itemIndex) => itemIndex === index ? { ...item, key: event.target.value } : item) })} placeholder="Field name" />
            <input aria-label="Field value" value={field.value} onChange={(event) => onChange({ ...body, fields: body.fields.map((item, itemIndex) => itemIndex === index ? { ...item, value: event.target.value } : item) })} placeholder="Value" />
            <button type="button" className="icon-button" aria-label="Remove field" onClick={() => onChange({ ...body, fields: body.fields.filter((_, itemIndex) => itemIndex !== index) })}><Icon name="close" /></button>
          </div>)}
          <Button type="button" onClick={() => onChange({ ...body, fields: [...body.fields, { key: '', value: '', enabled: true }] })}>Add field</Button>
        </div>
      )}
      {body.mode === 'multipart' && (
        <div className="body-fields-editor">
          {body.multipartFields.map((field, index) => <div className="body-field-row multipart-field-row" key={`multipart-${index}`}>
            <input type="checkbox" aria-label={`Enable ${field.key || `part ${index + 1}`}`} checked={field.enabled} onChange={(event) => onChange({ ...body, multipartFields: body.multipartFields.map((item, itemIndex) => itemIndex === index ? { ...item, enabled: event.target.checked } : item) })} />
            <select aria-label="Part type" value={field.kind} onChange={(event) => onChange({ ...body, multipartFields: body.multipartFields.map((item, itemIndex) => itemIndex === index ? { ...item, kind: event.target.value as 'text' | 'file' } : item) })}><option value="text">Text</option><option value="file">File</option></select>
            <input aria-label="Part name" value={field.key} onChange={(event) => onChange({ ...body, multipartFields: body.multipartFields.map((item, itemIndex) => itemIndex === index ? { ...item, key: event.target.value } : item) })} placeholder="Part name" />
            {field.kind === 'text'
              ? <input aria-label="Part value" value={field.value} onChange={(event) => onChange({ ...body, multipartFields: body.multipartFields.map((item, itemIndex) => itemIndex === index ? { ...item, value: event.target.value } : item) })} placeholder="Value" />
              : <Button type="button" onClick={() => { void chooseFile(index).catch((error) => onError?.(errorMessage(error))); }}>{field.file?.name || 'Choose file'}</Button>}
            <button type="button" className="icon-button" aria-label="Remove part" onClick={() => onChange({ ...body, multipartFields: body.multipartFields.filter((_, itemIndex) => itemIndex !== index) })}><Icon name="close" /></button>
          </div>)}
          <Button type="button" onClick={() => onChange({ ...body, multipartFields: [...body.multipartFields, { kind: 'text', key: '', value: '', enabled: true }] })}>Add part</Button>
        </div>
      )}
      {body.mode === 'binary' && (
        <div className="binary-body-picker">
          <Button type="button" onClick={() => { void chooseFile(null).catch((error) => onError?.(errorMessage(error))); }}>{body.file?.name || 'Choose file'}</Button>
          <span>{body.file ? `${body.file.name} · ${Math.round(body.file.size / 1024)} KB` : 'The selected file is read by the desktop app only when the request is sent.'}</span>
        </div>
      )}
      {body.mode === 'graphql' && (
        <div className="graphql-body-editor">
          <Field label="Query"><textarea className="code-editor" rows={7} value={body.query} onChange={(event) => onChange({ ...body, query: event.target.value })} placeholder={'query Example($id: ID!) {\\n  item(id: $id) { id name }\\n}'} /></Field>
          <Field label="Variables"><textarea className="code-editor" rows={4} value={body.variables} onChange={(event) => onChange({ ...body, variables: event.target.value })} placeholder={'{"id":"example"}'} /></Field>
        </div>
      )}
    </section>
  );
}
