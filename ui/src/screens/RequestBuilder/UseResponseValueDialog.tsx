// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import { api } from '../../api/client';
import { Icon } from '../../components/Icon/index.tsx';
import { arrayOf, errorMessage, record } from '../../bridge';
import { Button } from '../../components/Button.tsx';
import { Field } from '../../components/Field.tsx';
import { setJsonProperty } from '../../lib/format.ts';
import { resultError } from '../../lib/results.ts';
import type { Severity } from '../../types/ui.ts';
import type { Variable } from '../../types/workspace.ts';
import { useEffect, useRef, useState } from 'react';

export function UseResponseValueDialog({
  sourcePath,
  sourceSegments,
  sourceWorkspaceId,
  sourceOperationId,
  environmentId,
  environmentName,
  value,
  parameters,
  allowBody,
  body,
  headers,
  values,
  onValues,
  onBody,
  onHeaders,
  onVariablesSaved,
  onNotify,
  onClose,
}: {
  sourcePath: string;
  sourceSegments?: string[];
  sourceWorkspaceId: string;
  sourceOperationId: string;
  environmentId: string;
  environmentName: string;
  value: unknown;
  parameters: string[];
  allowBody: boolean;
  body: string;
  headers: string;
  values: Record<string, string>;
  onValues: (values: Record<string, string>) => void;
  onBody: (body: string) => void;
  onHeaders: (headers: string) => void;
  onVariablesSaved: (variables: Variable[]) => void;
  onNotify: (message: string, severity?: Severity) => void;
  onClose: () => void;
}) {
  const [target, setTarget] = useState<'parameter' | 'header' | 'body' | 'variable'>(parameters.length > 0 ? 'parameter' : allowBody ? 'body' : 'header');
  const [parameterName, setParameterName] = useState(parameters[0] || '');
  const [headerName, setHeaderName] = useState('');
  const [bodyPath, setBodyPath] = useState(sourcePath.split('.').pop() || sourcePath);
  const [variableName, setVariableName] = useState('');
  const [autoUpdate, setAutoUpdate] = useState(false);
  const [savingVariable, setSavingVariable] = useState(false);
  const [variableError, setVariableError] = useState('');
  const dialogRef = useRef<HTMLElement | null>(null);
  const printable = typeof value === 'string' ? value : JSON.stringify(value);
  const bodyPreview = target === 'body' ? setJsonProperty(body.trim() || '{}', bodyPath, value) : null;
  const canApply = target === 'parameter' ? !!parameterName : target === 'header' ? !!headerName.trim()
    : target === 'variable' ? !!variableName.trim() && !!environmentId && !!printable && !savingVariable
      : bodyPreview !== null;
  useEffect(() => {
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialogRef.current?.querySelector<HTMLElement>('select, input, button')?.focus();
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        event.stopImmediatePropagation();
        if (!savingVariable) onClose();
      } else if (event.key === 'Tab' && dialogRef.current) {
        const focusable = Array.from(dialogRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'));
        if (focusable.length === 0) return;
        const index = focusable.indexOf(document.activeElement as HTMLElement);
        if (event.shiftKey && index <= 0) {
          event.preventDefault();
          focusable[focusable.length - 1].focus();
        } else if (!event.shiftKey && (index === focusable.length - 1 || index < 0)) {
          event.preventDefault();
          focusable[0].focus();
        }
      }
    };
    window.addEventListener('keydown', closeOnEscape, true);
    return () => {
      window.removeEventListener('keydown', closeOnEscape, true);
      previousFocus?.focus();
    };
  }, [onClose, savingVariable]);
  const apply = async () => {
    if (target === 'parameter' && parameterName) {
      onValues({ ...values, [parameterName]: printable });
    } else if (target === 'header' && headerName.trim()) {
      const next = headers.split(/\r?\n/).filter((line) => {
        const separator = line.indexOf(':');
        return separator <= 0 || line.slice(0, separator).trim().toLowerCase() !== headerName.trim().toLowerCase();
      });
      next.push(`${headerName.trim()}: ${printable}`);
      onHeaders(next.join('\n'));
    } else if (target === 'body' && bodyPreview !== null) {
      onBody(bodyPreview);
    } else if (target === 'variable') {
      if (['accessToken', 'access_token'].includes(variableName.trim())) {
        setVariableError('This name is reserved for the request access token.');
        return;
      }
      setSavingVariable(true);
      setVariableError('');
      try {
        const result = record(await api.saveVariable({
          name: variableName.trim(), value: '', byEnvironment: { [environmentId]: printable },
        }));
        const problem = resultError(result);
        if (problem) throw new Error(problem);
        const saved = arrayOf<Variable>(result.variables);
        onVariablesSaved(saved);
        const variable = saved.find((item) => item.name.toLowerCase() === variableName.trim().toLowerCase());
        if (!variable) throw new Error('The saved variable could not be found.');
        if (autoUpdate && sourceSegments) {
          try {
            const mappingResult = record(await api.saveResponseMapping({
              workspaceId: sourceWorkspaceId, operationId: sourceOperationId, variableId: variable.id,
              environmentId, segments: sourceSegments,
            }));
            const mappingProblem = resultError(mappingResult);
            if (mappingProblem) throw new Error(mappingProblem);
          } catch (error) {
            onNotify(`Variable saved, but automatic updates were not configured: ${errorMessage(error)}`, 'error');
            onClose();
            return;
          }
        }
        onNotify(autoUpdate ? 'Variable saved with automatic updates.' : 'Variable saved.', 'success');
      } catch (error) {
        setVariableError(errorMessage(error));
        setSavingVariable(false);
        return;
      }
    }
    onClose();
  };
  return (
    <div className="response-value-scrim" role="presentation" onMouseDown={(event) => { if (!savingVariable && event.target === event.currentTarget) onClose(); }}>
      <section ref={dialogRef} className="response-value-dialog" role="dialog" aria-modal="true" aria-labelledby="response-value-title">
        <div className="request-section-head">
          <div><h3 id="response-value-title">Use response value</h3><p>{sourcePath}</p></div>
          <button type="button" className="icon-button" onClick={onClose} disabled={savingVariable} aria-label="Close"><Icon name="close" /></button>
        </div>
        <div className="response-value-source"><span>Value</span><code>{printable}</code></div>
        <Field label="Insert into">
          <select value={target} onChange={(event) => setTarget(event.target.value as typeof target)}>
            <option value="parameter" disabled={parameters.length === 0}>Request parameter</option>
            <option value="header">Request header</option>
            <option value="body" disabled={!allowBody}>JSON body property</option>
            <option value="variable">New variable</option>
          </select>
        </Field>
        {target === 'parameter' && <Field label="Parameter"><select value={parameterName} onChange={(event) => setParameterName(event.target.value)}>{parameters.map((name) => <option key={name} value={name}>{name}</option>)}</select></Field>}
        {target === 'header' && <Field label="Header name"><input value={headerName} onChange={(event) => setHeaderName(event.target.value)} placeholder="X-Order-Id" /></Field>}
        {target === 'body' && <Field label="JSON path" hint="Existing nested paths are updated; missing objects are created."><input value={bodyPath} onChange={(event) => setBodyPath(event.target.value)} placeholder="order.id" /></Field>}
        {target === 'variable' && (
          <>
            <Field label="Variable name" hint={`Stored locally for ${environmentName || 'the selected environment'}. Values are not encrypted.`}><input value={variableName} onChange={(event) => setVariableName(event.target.value)} placeholder="orderId" /></Field>
            {!environmentId && <p className="field-error">Choose an environment in the request first.</p>}
            <label className="check-row"><input type="checkbox" checked={autoUpdate} disabled={!sourceSegments?.length || !['string', 'number', 'boolean'].includes(typeof value)} onChange={(event) => setAutoUpdate(event.target.checked)} /><span><strong>Update after this API succeeds</strong><small>Only for {environmentName || 'the selected environment'}. Requests are never sent automatically. Sensitive, null, and XML properties cannot be mapped.</small></span></label>
            {variableError && <p className="field-error" role="alert">{variableError}</p>}
          </>
        )}
        {target === 'body' && bodyPreview === null && <p className="field-error">The current body must be valid JSON and the target must be an object path.</p>}
        <div className="response-value-preview">
          <span>Preview</span>
          <code>{target === 'parameter' ? `${parameterName} = ${printable}` : target === 'header' ? `${headerName || 'Header'}: ${printable}` : target === 'variable' ? `{{${variableName || 'variable'}}} = ${printable}` : bodyPreview || 'Invalid JSON body'}</code>
        </div>
        <div className="dialog-actions"><Button type="button" onClick={onClose} disabled={savingVariable}>Cancel</Button><Button type="button" variant="primary" disabled={!canApply} onClick={() => { void apply(); }}>{savingVariable ? 'Saving…' : target === 'variable' ? 'Save variable' : 'Insert value'}</Button></div>
      </section>
    </div>
  );
}
