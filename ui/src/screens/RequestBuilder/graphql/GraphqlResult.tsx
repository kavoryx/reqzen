import { useMemo } from 'react';
import { GRAPHQL_CLASS_LABEL, graphqlResultClass, parseGraphqlResult } from '../../../lib/graphql/result.ts';
import type { GraphqlResultClass } from '../../../lib/graphql/result.ts';
import { pagingSummary } from '../../../lib/graphql/pagination.ts';

function Tree({ name, value, depth }: { name: string; value: unknown; depth: number }) {
  if (value === null || typeof value !== 'object') {
    return <li className="gql-result-leaf"><span className="gql-result-key">{name}</span><span className={`gql-result-value${value === null ? ' null' : ''}`}>{value === null ? 'null' : JSON.stringify(value)}</span></li>;
  }
  const entries: Array<[string, unknown]> = Array.isArray(value) ? value.slice(0, 200).map((item, index) => [String(index), item]) : Object.entries(value as object);
  const summary = Array.isArray(value) ? `${name} [${value.length}]` : name;
  return (
    <li>
      <details open={depth < 2}>
        <summary className="gql-result-key">{summary}</summary>
        <ul className="gql-result-tree">{entries.map(([key, child]) => <Tree key={key} name={key} value={child} depth={depth + 1} />)}</ul>
      </details>
    </li>
  );
}

/** Success / partial / failed badge, the errors list and the data tree for a GraphQL response. */
export function GraphqlResult({ status, body, resultClass, pagination }: { status: number | null | undefined; body: unknown; resultClass?: string; pagination?: { pages?: unknown; stoppedBecause?: unknown } | null }) {
  const parsed = useMemo(() => parseGraphqlResult(body), [body]);
  const computed = graphqlResultClass(status, parsed);
  const known: GraphqlResultClass | null = resultClass === 'success' || resultClass === 'partial' || resultClass === 'failed' ? resultClass : null;
  const outcome = known ?? computed;
  if (typeof status !== 'number') return null;
  return (
    <div className="gql-result" data-testid="graphql-result">
      <div className="gql-result-head">
        <span className={`gql-result-badge ${outcome}`} data-testid="graphql-result-badge">{GRAPHQL_CLASS_LABEL[outcome]}</span>
        {outcome === 'partial' && <span className="gql-hint">Some fields returned data and some returned errors.</span>}
        {!parsed.valid && <span className="gql-hint">The response is not a GraphQL JSON object.</span>}
      </div>
      {pagination && pagingSummary(pagination) && <p className="gql-hint" role="status" data-testid="graphql-paging-summary">{pagingSummary(pagination)}</p>}
      {parsed.errors.length > 0 && (
        <ul className="gql-result-errors" aria-label="GraphQL errors">
          {parsed.errors.map((error, index) => (
            <li key={`${index}-${error.message}`}>
              <strong>{error.message}</strong>
              {error.path && <code>{error.path}</code>}
              {error.code && <span className="gql-result-code">{error.code}</span>}
            </li>
          ))}
        </ul>
      )}
      {parsed.valid && parsed.hasData && (
        <details className="gql-result-data" open>
          <summary>Data</summary>
          <ul className="gql-result-tree"><Tree name="data" value={parsed.data} depth={0} /></ul>
        </details>
      )}
    </div>
  );
}
