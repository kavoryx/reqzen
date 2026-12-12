// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import { api } from '../api/client';
import { confirmAction } from './ConfirmDialog/index.tsx';
import { insecureTokenRequest } from '../lib/confirmations.ts';
import { errorMessage, record } from '../bridge';
import { methods } from '../constants/http.ts';
import { resultError } from '../lib/results.ts';
import { parseTokenCurl, tokenCurl } from '../tokenCurl.mjs';
import type { TokenCurlConfig } from '../tokenCurl.mjs';
import type { Environment, TokenType } from '../types/workspace.ts';
import { Button } from './Button.tsx';
import { Dialog } from './Dialog.tsx';
import { Field } from './Field.tsx';
import { useMemo, useState } from 'react';

export type TokenDraft = TokenCurlConfig & { name: string; tokenField: string; environmentIds: string[] };

export function TokenTypeDialog({
  initial, environments = [], onSave, onClose,
}: {
  initial: TokenType;
  environments?: Environment[];
  onSave: (config: TokenDraft) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<TokenDraft>({
    name: initial.name,
    url: initial.url || '',
    method: initial.method || 'POST',
    headers: initial.headers || '',
    body: initial.body || '',
    contentType: initial.contentType || 'json',
    auth: initial.auth || 'none',
    basic: initial.basic || '',
    tokenField: initial.tokenField || 'access_token',
    environmentIds: initial.environmentIds ?? [],
  });
  const [curl, setCurl] = useState('');
  const [copiedCurl, setCopiedCurl] = useState('');
  const [message, setMessage] = useState('');
  const [messageError, setMessageError] = useState(false);
  const [convertLegacy, setConvertLegacy] = useState(false);
  const [busy, setBusy] = useState(false);
  const endpointValid = useMemo(() => {
    try {
      const url = new URL(draft.url.trim());
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
    } catch {
      return false;
    }
  }, [draft.url]);
  const bodyValid = useMemo(() => {
    if (draft.contentType === 'form' || !draft.body.trim()) return true;
    try {
      JSON.parse(draft.body);
      return true;
    } catch {
      return false;
    }
  }, [draft.body, draft.contentType]);
  const basicValid = draft.auth !== 'basic' || /^Basic [A-Za-z0-9+/]+=*$/.test(draft.basic.trim());
  const requestReady = Boolean(
    draft.name.trim()
    && endpointValid
    && /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/.test(draft.tokenField.trim())
    && bodyValid
    && basicValid
  );
  const canTest = requestReady && draft.auth !== 'bearer';
  const update = (patch: Partial<typeof draft>) => {
    setDraft((current) => ({ ...current, ...patch }));
    setCopiedCurl('');
    setMessage('');
  };
  const importCurl = () => {
    try {
      const { droppedBearer, securityWarning, ...parsed } = parseTokenCurl(curl);
      update(parsed);
      setMessageError(false);
      const notes = [];
      if (droppedBearer) notes.push('The Bearer value was not saved; the selected environment’s access token will be used.');
      if (securityWarning) notes.push('The source command disables TLS certificate verification. Recheck the endpoint before testing it.');
      setMessage(`Imported. ${notes.length ? notes.join(' ') : 'Review the request before saving or testing.'}`);
    } catch (error) {
      setMessageError(true);
      setMessage(errorMessage(error));
    }
  };
  const copyCurl = async () => {
    const command = tokenCurl(draft);
    setCopiedCurl(command);
    try {
      await navigator.clipboard.writeText(command);
      setMessageError(false);
      setMessage('Curl copied. It may contain credentials or other sensitive values; keep it private.');
    } catch {
      setMessageError(true);
      setMessage('Could not copy automatically. Select and copy the command below.');
    }
  };
  const testRequest = async () => {
    if (!canTest) return;
    setBusy(true);
    setMessage('');
    try {
      const result = record(await api.fetchToken({
        ...draft,
        preview: true,
        confirmWrite: true,
        confirmInsecure: draft.url?.startsWith('http:')
          && ['bearer', 'basic'].includes(draft.auth || 'none')
          && await confirmAction(insecureTokenRequest(draft.url)),
        acceptIncomplete: false,
        validateConfig: true,
      }));
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      if (result.ok !== true || typeof result.token !== 'string') throw new Error('The token response did not contain an access token.');
      setMessageError(false);
      setMessage(`Token found (${result.token.length} characters, HTTP ${String(result.status)}). The token was not shown or saved.`);
    } catch (error) {
      setMessageError(true);
      setMessage(`Test failed: ${errorMessage(error)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog title={initial.id ? 'Edit token type' : 'Add token type'} detail="Configure a reusable token request, or start with an existing curl command." onClose={onClose} className="wide-dialog token-type-dialog">
        <form className="dialog-form token-type-form" onSubmit={(event) => { event.preventDefault(); if (requestReady && (initial.mode !== 'api' || convertLegacy)) void onSave(draft); }}>
          <fieldset className="token-editor-fields" disabled={busy}>
            {initial.mode === 'api' && <label className="check-row"><input type="checkbox" checked={convertLegacy} onChange={(event) => setConvertLegacy(event.target.checked)} /><span><strong>Convert this catalog-based token type to a token endpoint</strong><small>Saving replaces its catalog API configuration with the request below.</small></span></label>}
            <section className="token-form-section">
              <div className="token-section-heading"><span className="token-section-step">1</span><div><h3>Request details</h3><p>Name the token type and provide the exact endpoint used to request a token.</p></div></div>
              <Field label="Token type name" required><input required autoFocus value={draft.name} onChange={(event) => update({ name: event.target.value })} placeholder="Support token" /></Field>
              <div className="form-grid token-request-grid">
                <Field label="Method" required><select value={draft.method} onChange={(event) => update({ method: event.target.value })}>{methods.filter((method) => !['HEAD', 'OPTIONS'].includes(method)).map((method) => <option key={method}>{method}</option>)}</select></Field>
                <Field label="Token endpoint" required hint={draft.url.trim() && !endpointValid ? 'Enter a valid HTTP(S) endpoint without credentials in the address.' : undefined}><input required value={draft.url} onChange={(event) => update({ url: event.target.value })} placeholder="https://auth.example.com/oauth/token" /></Field>
              </div>
              <div className="form-grid">
                <Field label="Content type"><select value={draft.contentType} onChange={(event) => update({ contentType: event.target.value === 'form' ? 'form' : 'json' })}><option value="json">JSON</option><option value="form">Form</option></select></Field>
                <Field label="Access token field" required><input required value={draft.tokenField} onChange={(event) => update({ tokenField: event.target.value })} placeholder="access_token" /></Field>
              </div>
              {environments.length > 0 && (
                <fieldset className="token-environments" data-token-environments>
                  <legend>Valid for environments</legend>
                  <p className="field-hint">{draft.environmentIds.length === 0 ? 'All environments. Tick some to limit where this token type may be used; using it elsewhere asks for confirmation.' : 'Using this token type in any other environment asks for confirmation.'}</p>
                  {environments.map((environment) => {
                    const id = environment.id || environment.environmentId || '';
                    return (
                      <label className="check-row" key={id}>
                        <input type="checkbox" checked={draft.environmentIds.includes(id)} onChange={(event) => update({ environmentIds: event.target.checked ? [...draft.environmentIds, id] : draft.environmentIds.filter((value) => value !== id) })} />
                        <span><strong>{environment.name}{environment.production ? ' · Production' : ''}</strong></span>
                      </label>
                    );
                  })}
                </fieldset>
              )}
            </section>
            <section className="token-form-section token-auth-section">
              <div className="token-section-heading"><span className="token-section-step">2</span><div><h3>Request data</h3><p>Add the headers, body, and authentication expected by your token provider.</p></div></div>
              <Field label="Import from curl" hint="Paste a command to fill the request. It is parsed locally and never executed.">
                <textarea className="code-editor" rows={3} value={curl} onChange={(event) => setCurl(event.target.value)} placeholder="curl -X POST 'https://auth.example.com/token' -u 'client:secret' -d 'grant_type=client_credentials'" />
              </Field>
              <div className="token-import-action"><Button type="button" disabled={!curl.trim()} onClick={importCurl}>Fill from curl</Button></div>
              <Field label="Request headers"><textarea className="code-editor" rows={3} value={draft.headers} onChange={(event) => update({ headers: event.target.value })} placeholder="Accept: application/json" /></Field>
              <Field label="Request body" hint={draft.contentType === 'json' && !bodyValid ? 'Enter a valid JSON body.' : 'Credentials and request data are stored locally with this token type.'}><textarea className="code-editor" rows={5} value={draft.body} onChange={(event) => update({ body: event.target.value })} placeholder='{"client":"reqzen"}' /></Field>
              <Field label="Authentication"><select value={draft.auth} onChange={(event) => update({ auth: event.target.value === 'basic' ? 'basic' : event.target.value === 'bearer' ? 'bearer' : 'none' })}><option value="none">None</option><option value="bearer">Bearer token from selected environment</option><option value="basic">Basic authentication</option></select></Field>
              {draft.auth === 'basic' && <Field label="Basic credential" required hint={draft.basic.trim() && !basicValid ? 'Use the format Basic followed by the base64-encoded client ID and secret.' : 'Authorization value in the form Basic followed by the base64-encoded credentials.'}><input required type="password" autoComplete="off" value={draft.basic} onChange={(event) => update({ basic: event.target.value })} placeholder="Basic …" /></Field>}
            </section>
            <section className="token-form-section token-test-section">
              <div className="token-section-heading"><span className="token-section-step">3</span><div><h3>Test token request</h3><p>Send this exact endpoint once without saving its token value, or copy a reusable curl command.</p></div></div>
              <div className="token-editor-actions">
                <Button variant="primary" type="button" disabled={!canTest || busy} onClick={() => { void testRequest(); }}>{busy ? 'Testing…' : 'Test token request'}</Button>
                <Button type="button" disabled={!requestReady} onClick={() => { void copyCurl(); }}>Copy curl</Button>
              </div>
              {draft.auth === 'bearer' && <p className="token-test-hint">Bearer-token testing is available after saving, because the value comes from the environment selected when the request runs.</p>}
              {copiedCurl && <Field label="Curl command" hint="This command may contain secrets."><textarea className="code-editor" readOnly rows={4} value={copiedCurl} onFocus={(event) => event.currentTarget.select()} /></Field>}
            </section>
          </fieldset>
          {message && <p role="status" className={messageError ? 'field-error' : 'token-test-success'}>{message}</p>}
          <div className="dialog-actions token-dialog-actions"><span>{requestReady ? 'All required details are complete.' : 'Complete the required fields to continue.'}</span><Button type="button" onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" disabled={busy || !requestReady || (initial.mode === 'api' && !convertLegacy)}>Save token type</Button></div>
        </form>
    </Dialog>
  );
}
