// The editor for an OAuth sign-in (step S65). It is a token type of its own kind; the token it gets is used like any other.
import { useMemo, useState } from 'react';
import type { Environment, TokenType } from '../types/workspace.ts';
import { draftFromToken, flowLabels, oauthProblems, type OAuthDraft } from '../lib/oauth.ts';
import { Button } from './Button.tsx';
import { Dialog } from './Dialog.tsx';
import { Field } from './Field.tsx';

export function OAuthTypeDialog({ initial, environments = [], onSave, onClose }: {
  initial: TokenType;
  environments?: Environment[];
  onSave: (draft: OAuthDraft) => Promise<void>;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<OAuthDraft>(() => draftFromToken(initial));
  const [busy, setBusy] = useState(false);
  const hasSavedSecret = initial.oauth?.hasClientSecret === true;
  const problems = useMemo(() => oauthProblems(draft, hasSavedSecret), [draft, hasSavedSecret]);
  const update = (patch: Partial<OAuthDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const submit = async () => { if (problems.length) return; setBusy(true); try { await onSave(draft); } finally { setBusy(false); } };
  return (
    <Dialog title={initial.id ? 'Edit OAuth sign-in' : 'Add OAuth sign-in'} detail="Get access tokens from an OAuth 2 provider. Tokens are refreshed for you before they run out." onClose={onClose} className="wide-dialog token-type-dialog">
      <form className="dialog-form token-type-form" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
        <fieldset className="token-editor-fields" disabled={busy}>
          <section className="token-form-section">
            <Field label="Name" required><input required autoFocus value={draft.name} onChange={(event) => update({ name: event.target.value })} placeholder="Provider sign-in" /></Field>
            <Field label="How to sign in" required>
              <select value={draft.flow} onChange={(event) => update({ flow: event.target.value as OAuthDraft['flow'] })}>
                {(Object.keys(flowLabels) as Array<OAuthDraft['flow']>).map((flow) => <option key={flow} value={flow}>{flowLabels[flow]}</option>)}
              </select>
            </Field>
            {draft.flow === 'code' && (
              <>
                <Field label="Authorise address" required hint="The provider's sign-in page."><input required value={draft.authorizeUrl} onChange={(event) => update({ authorizeUrl: event.target.value })} placeholder="https://auth.example.com/authorize" /></Field>
                <p className="token-test-hint" data-oauth-redirect>
                  Reqzen opens this page in your browser and listens for the answer only on this computer: <code>http://127.0.0.1:&lt;random port&gt;/callback</code>.
                  Register <code>http://127.0.0.1/callback</code> as a redirect address with your provider; loopback addresses accept any port. The exact address is shown each time you sign in.
                </p>
              </>
            )}
            {draft.flow === 'device' && <Field label="Device address" required hint="Where the provider issues a device code."><input required value={draft.deviceUrl} onChange={(event) => update({ deviceUrl: event.target.value })} placeholder="https://auth.example.com/device/code" /></Field>}
            <Field label="Token address" required><input required value={draft.tokenUrl} onChange={(event) => update({ tokenUrl: event.target.value })} placeholder="https://auth.example.com/token" /></Field>
            <div className="form-grid">
              <Field label="Client ID" required><input required value={draft.clientId} onChange={(event) => update({ clientId: event.target.value })} autoComplete="off" /></Field>
              <Field label="Client secret" required={draft.flow === 'client_credentials' && !hasSavedSecret} hint={hasSavedSecret ? 'A secret is saved. Leave this empty to keep it.' : draft.flow === 'client_credentials' ? 'Kept in the secure store, never shown again.' : 'Optional. Kept in the secure store, never shown again.'}>
                <input type="password" value={draft.clientSecret} onChange={(event) => update({ clientSecret: event.target.value })} autoComplete="new-password" placeholder={hasSavedSecret ? '••••••••' : ''} />
              </Field>
            </div>
            <div className="form-grid">
              <Field label="Send client credentials"><select value={draft.clientAuth} onChange={(event) => update({ clientAuth: event.target.value === 'basic' ? 'basic' : 'body' })}><option value="body">In the request body</option><option value="basic">As a Basic header</option></select></Field>
              <Field label="Scopes" hint="Separated by spaces."><input value={draft.scopes} onChange={(event) => update({ scopes: event.target.value })} placeholder="read write" /></Field>
            </div>
            {environments.length > 0 && (
              <fieldset className="token-environments" data-token-environments>
                <legend>Valid for environments</legend>
                <p className="field-hint">{draft.environmentIds.length === 0 ? 'All environments. Each environment signs in separately.' : 'Using this sign-in elsewhere asks for confirmation.'}</p>
                {environments.map((environment) => {
                  const id = environment.id || environment.environmentId || '';
                  return (
                    <label className="check-row" key={id}>
                      <input type="checkbox" checked={draft.environmentIds.includes(id)} onChange={(event) => update({ environmentIds: event.target.checked ? [...draft.environmentIds, id] : draft.environmentIds.filter((item) => item !== id) })} />
                      <span><strong>{environment.name}{environment.production ? ' · Production' : ''}</strong></span>
                    </label>
                  );
                })}
              </fieldset>
            )}
          </section>
        </fieldset>
        {problems.length > 0 && <ul className="token-test-hint" aria-label="Still needed">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>}
        <div className="dialog-actions token-dialog-actions"><span>{problems.length ? 'Complete the required fields to continue.' : 'All required details are complete.'}</span><Button type="button" onClick={onClose}>Cancel</Button><Button variant="primary" type="submit" disabled={problems.length > 0 || busy}>{busy ? 'Saving…' : 'Save sign-in'}</Button></div>
      </form>
    </Dialog>
  );
}
