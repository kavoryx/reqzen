import { driftHeadline, type DriftReport, type SchemaFetchResult } from '../../../lib/graphql/drift.ts';

function Findings({ title, report, emptyText }: { title: string; report: DriftReport | null | undefined; emptyText: string }) {
  if (!report) return null;
  return (
    <div className="gql-drift-block">
      <h5>{title} <span className="gql-hint">{driftHeadline(report)}</span></h5>
      {report.findings.length === 0
        ? <p className="gql-hint">{emptyText}</p>
        : (
          <ul className="gql-drift-list" aria-label={title}>
            {report.findings.map((finding, index) => (
              <li key={`${finding.kind}-${finding.path}-${index}`} className={`gql-drift-${finding.severity}`}>
                <span className="gql-drift-badge">{finding.severity === 'breaking' ? 'Breaking' : finding.severity === 'non-breaking' ? 'Non-breaking' : 'Note'}</span>
                <span>{finding.message}</span>
              </li>
            ))}
          </ul>
        )}
      {report.summary.otherOnlyTypes > 0 && <p className="gql-hint">{report.summary.otherOnlyTypes} other type{report.summary.otherOnlyTypes === 1 ? '' : 's'} exist only on the server.</p>}
    </div>
  );
}

/** "Fetch schema" and the drift report. Nothing is sent until the button is pressed. */
export function SchemaPanel({ result, busy, onFetch }: { result: SchemaFetchResult | null; busy: boolean; onFetch: () => void }) {
  return (
    <details className="gql-schema-panel" data-testid="graphql-schema-panel" open={result !== null}>
      <summary>Live schema and drift</summary>
      <p className="gql-hint">Fetch schema sends the standard introspection query to the selected environment, only when you press the button. The result is compared with what was scanned from source.</p>
      <div className="gql-paging">
        <button type="button" className="button button-secondary" disabled={busy} onClick={onFetch}>Fetch schema</button>
        {result?.ok && result.counts && <span className="gql-hint" role="status">Fetched {result.counts.types} types, {result.counts.queries} queries, {result.counts.mutations} mutations.</span>}
      </div>
      {result && !result.ok && <p className="gql-warning" role="alert">{(result.problems && result.problems[0]) || 'The schema could not be fetched.'}</p>}
      {result?.ok && result.truncated && <p className="gql-warning">The schema is very large, so only the first types were kept.</p>}
      {result?.ok && result.drift && (
        <div className="gql-drift">
          <Findings title="Scanned source against the live server" report={result.drift.scanned} emptyText="The live server matches the scanned source for the types and fields that were scanned." />
          {!result.drift.scanned && <p className="gql-hint">No scanned schema was saved with this catalog, so there is nothing to compare against.</p>}
          <Findings title="Changes since the last fetch" report={result.drift.previous} emptyText="No changes since the last fetch." />
          {!result.drift.previous && <p className="gql-hint">This is the first fetch for this environment, so there is no earlier fetch to compare with.</p>}
        </div>
      )}
    </details>
  );
}
