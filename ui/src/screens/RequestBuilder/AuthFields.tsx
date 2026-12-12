// The fields for Basic, Digest, API key and AWS Signature V4 (step S66). Shown inside the Authentication panel.
import { Field } from '../../components/Field.tsx';
import { authProblems, setRequestAuth, useRequestAuth } from '../../state/requestAuth.ts';

const secretProps = { type: 'password' as const, autoComplete: 'off', spellCheck: false };

export function AuthFields() {
  const auth = useRequestAuth();
  if (auth.kind === 'none') return null;
  const problems = authProblems(auth);
  return (
    <div className="auth-fields" data-auth-kind={auth.kind}>
      {(auth.kind === 'basic' || auth.kind === 'digest') && (
        <div className="form-grid">
          <Field label="User name" required><input value={auth.username} onChange={(event) => setRequestAuth({ username: event.target.value })} autoComplete="off" /></Field>
          <Field label="Password"><input {...secretProps} value={auth.password} onChange={(event) => setRequestAuth({ password: event.target.value })} /></Field>
        </div>
      )}
      {auth.kind === 'apikey' && (
        <div className="form-grid">
          <Field label="Put the key in">
            <select value={auth.placement} onChange={(event) => setRequestAuth({ placement: event.target.value === 'query' ? 'query' : event.target.value === 'cookie' ? 'cookie' : 'header' })}>
              <option value="header">A header</option><option value="query">The address (query)</option><option value="cookie">A cookie</option>
            </select>
          </Field>
          <Field label="Name" required><input value={auth.name} onChange={(event) => setRequestAuth({ name: event.target.value })} autoComplete="off" /></Field>
          <Field label="Key" required><input {...secretProps} value={auth.value} onChange={(event) => setRequestAuth({ value: event.target.value })} /></Field>
        </div>
      )}
      {auth.kind === 'sigv4' && (
        <>
          <div className="form-grid">
            <Field label="Access key ID" required><input value={auth.accessKeyId} onChange={(event) => setRequestAuth({ accessKeyId: event.target.value })} autoComplete="off" /></Field>
            <Field label="Secret access key" required><input {...secretProps} value={auth.secretAccessKey} onChange={(event) => setRequestAuth({ secretAccessKey: event.target.value })} /></Field>
          </div>
          <div className="form-grid">
            <Field label="Region" required><input value={auth.region} onChange={(event) => setRequestAuth({ region: event.target.value })} placeholder="us-east-1" /></Field>
            <Field label="Service" required><input value={auth.service} onChange={(event) => setRequestAuth({ service: event.target.value })} placeholder="execute-api" /></Field>
            <Field label="Session token" hint="Optional."><input {...secretProps} value={auth.sessionToken} onChange={(event) => setRequestAuth({ sessionToken: event.target.value })} /></Field>
          </div>
        </>
      )}
      <p className="token-test-hint">Kept in memory only for this session. Added when the request is sent, and never saved to History or shown in the cURL preview.{auth.kind === 'digest' ? ' The first request goes without credentials; Reqzen answers the server\'s challenge and sends again.' : ''}</p>
      {problems.length > 0 && <ul className="token-test-hint" aria-label="Still needed">{problems.map((problem) => <li key={problem}>{problem}</li>)}</ul>}
    </div>
  );
}
