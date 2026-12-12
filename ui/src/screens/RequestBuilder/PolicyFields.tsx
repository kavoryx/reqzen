// Timeout and retries for the requests you send (step S60). A request is repeated only when that is safe, and every repeat is listed in the result.
import { Field } from '../../components/Field.tsx';
import { setRequestPolicy, useRequestPolicy } from '../../state/requestPolicy.ts';

export function PolicyFields() {
  const policy = useRequestPolicy();
  return (
    <details className="policy-panel">
      <summary>Timeout and retries{policy.retries > 0 || policy.timeoutSeconds !== 30 ? ' · changed' : ''}</summary>
      <div className="policy-body">
        <Field label="Timeout (seconds)" hint="How long to wait for the server. 1 to 120.">
          <input type="number" min={1} max={120} value={policy.timeoutSeconds} onChange={(event) => setRequestPolicy({ timeoutSeconds: Number(event.target.value) })} />
        </Field>
        <Field label="Retries" hint="Tried again after a timeout, a reset connection or a 408, 429, 502, 503 or 504. Waits a little longer each time.">
          <select value={policy.retries} onChange={(event) => setRequestPolicy({ retries: Number(event.target.value) })}>
            <option value={0}>None</option><option value={1}>1</option><option value={2}>2</option><option value={3}>3</option>
          </select>
        </Field>
        <label className="policy-unsafe">
          <input type="checkbox" checked={policy.retryNonIdempotent} disabled={policy.retries === 0} onChange={(event) => setRequestPolicy({ retryNonIdempotent: event.target.checked })} />
          {' '}Also retry POST and PATCH. This can repeat a change on the server.
        </label>
      </div>
    </details>
  );
}
