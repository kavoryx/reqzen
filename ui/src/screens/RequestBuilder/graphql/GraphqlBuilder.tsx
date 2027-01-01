// GraphQL request builder (step S27): arguments form, selection tree, variables editor and document preview, all kept in sync.
// It writes the request body (mode "graphql": query + variables) so the normal send path posts it.
import { useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from '../../../components/Icon/index.tsx';
import type { GraphqlSchema, Operation } from '../../../types/api.ts';
import type { RequestBodyDefinition } from '../../../types/request.ts';
import { buildDocument } from '../../../lib/graphql/document.ts';
import { evaluateGuards, measureDocument, type GuardThresholds } from '../../../lib/graphql/guards.ts';
import { FETCH_ALL_MAX_PAGES, detectPagination, nextPageVariables, type SendOptions } from '../../../lib/graphql/pagination.ts';
import { buildTree, defaultSelection, locksFrom, selectionToFields, isComposite, DEFAULT_SELECTION_OPTIONS, type Selection } from '../../../lib/graphql/selection.ts';
import { formFromVariables, initialForm, variablesFromForm, type ArgumentSpec, type FormValue } from '../../../lib/graphql/variables.ts';
import { ArgumentsForm } from './ArgumentsForm.tsx';
import { DocumentPreview } from './DocumentPreview.tsx';
import { SchemaPanel } from './SchemaPanel.tsx';
import { SelectionTree } from './SelectionTree.tsx';
import type { SchemaFetchResult } from '../../../lib/graphql/drift.ts';
import { VariablesEditor } from './VariablesEditor.tsx';
import { requestSubscription, useStreamsAvailable } from '../stream/handoff.ts';

export function GraphqlBuilder({ operation, schema, body, onBody, onBlockers, guards, responseBody, busy, onRun, schemaResult }: {
  operation: Operation;
  schema: GraphqlSchema | null;
  body: RequestBodyDefinition;
  onBody: (body: RequestBodyDefinition) => void;
  /** Problems that must be fixed before sending (empty for custom documents). */
  onBlockers: (problems: string[]) => void;
  /** Thresholds for the size warnings shown before sending. */
  guards: GuardThresholds;
  /** Body of the response currently shown, used to find the next page. */
  responseBody: unknown;
  busy: boolean;
  /** Sends the request now, optionally fetching every page or with other variables. */
  onRun: (options?: SendOptions) => void;
  /** Result of the last Fetch schema for this service and environment. */
  schemaResult: SchemaFetchResult | null;
}) {
  const info = operation.graphql;
  const args: ArgumentSpec[] = useMemo(() => (info ? info.arguments.map((a) => ({ name: a.name, typeRef: a.typeRef || a.type, required: a.required, default: a.default ?? null, description: a.description })) : []), [info]);
  const returnType = info?.returnType || '';
  const tree = useMemo(() => buildTree(schema, returnType), [schema, returnType]);
  const locks = useMemo(() => locksFrom(info?.nestedFieldPermissions || []), [info]);
  const composite = isComposite(schema, returnType);
  const selectionOptions = { ...DEFAULT_SELECTION_OPTIONS };

  const [form, setForm] = useState<Record<string, FormValue>>(() => initialForm(schema, args));
  const [selection, setSelection] = useState<Selection>(() => defaultSelection(schema, returnType, new Set(locks.keys())));
  const [includeTypename, setIncludeTypename] = useState(false);
  const [customQuery, setCustomQuery] = useState<string | null>(null);
  const streams = useStreamsAvailable();
  const [variablesText, setVariablesText] = useState('');
  const [unknownKeys, setUnknownKeys] = useState<string[]>([]);
  const lastEmitted = useRef('');

  const typed = useMemo(() => variablesFromForm(schema, args, form), [schema, args, form]);
  const generated = useMemo(() => buildDocument({
    operationType: operation.operationType || 'query',
    field: info?.field || '',
    args: args.map((a) => ({ name: a.name, typeRef: a.typeRef, value: typed.variables[a.name], required: a.required, hasDefault: a.default !== null && a.default !== undefined })),
    selection: selectionToFields(tree, selection),
    includeTypename,
  }), [operation.operationType, info?.field, args, typed.variables, tree, selection, includeTypename]);

  // Form -> variables text. Typing JSON (below) goes the other way.
  const variablesJson = JSON.stringify(typed.variables, null, 2);
  useEffect(() => { setVariablesText(variablesJson); }, [variablesJson]);

  const query = customQuery ?? generated.query;
  const blockers: string[] = [];
  if (customQuery === null) {
    for (const e of typed.errors) blockers.push(`${e.path}: ${e.message}`);
    if (composite && selection.size === 0) blockers.push('Choose at least one field to return.');
    for (const p of generated.problems) blockers.push(p);
  }
  const blockerKey = blockers.join('\n');
  useEffect(() => { onBlockers(blockerKey ? blockerKey.split('\n') : []); }, [blockerKey, onBlockers]);
  useEffect(() => () => onBlockers([]), [onBlockers]);

  // A request restored from history arrives from outside: adopt it as a custom document.
  useEffect(() => {
    if (body.mode !== 'graphql' || !body.query.trim()) return;
    if (`${body.query}\u0000${body.variables}` === lastEmitted.current) return;
    setCustomQuery(body.query);
    try { setVariablesText(JSON.stringify(JSON.parse(body.variables || '{}'), null, 2)); } catch { setVariablesText(body.variables || '{}'); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body.query, body.variables]);

  // Write the request body after checking the previous emission, so its acknowledgement is not mistaken for a restore.
  const variablesForBody = customQuery === null ? JSON.stringify(typed.variables) : (() => { try { return JSON.stringify(JSON.parse(variablesText || '{}')); } catch { return '{}'; } })();
  useEffect(() => {
    const key = `${query}\u0000${variablesForBody}`;
    lastEmitted.current = key;
    onBody({ ...body, mode: 'graphql', mediaType: 'application/json', format: 'json', query, variables: variablesForBody });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- body is the thing being written
  }, [query, variablesForBody]);

  const guardWarnings = useMemo(() => evaluateGuards(measureDocument(query), guards), [query, guards]);
  const pagination = useMemo(() => detectPagination(info, schema), [info, schema]);
  const [pagingNote, setPagingNote] = useState('');
  useEffect(() => { setPagingNote(''); }, [responseBody]);
  const currentVariables = (): Record<string, unknown> => {
    if (customQuery === null) return typed.variables;
    try { return JSON.parse(variablesText || '{}') as Record<string, unknown>; } catch { return {}; }
  };
  const goToNextPage = () => {
    if (!pagination) return;
    const next = nextPageVariables(pagination, currentVariables(), responseBody);
    if ('none' in next) { setPagingNote(next.none); return; }
    applyVariablesText(JSON.stringify(next.variables, null, 2));
    onRun({ variables: JSON.stringify(next.variables) });
  };
  const needsPageInfo = pagination?.kind === 'cursor' && !/pageInfo/.test(query);

  const applyVariablesText = (text: string) => {
    setVariablesText(text);
    try {
      const parsed = JSON.parse(text || '{}') as Record<string, unknown>;
      const next = formFromVariables(schema, args, parsed);
      setUnknownKeys(next.unknown);
      if (customQuery === null) setForm(next.form);
    } catch { /* the editor shows the error */ }
  };

  return (
    <section className="gql-builder" aria-label="GraphQL request">
      <div className="gql-head">
        <span className={`method method-${operation.operationType || 'query'}`}>{String(operation.operationType || 'query').toUpperCase()}</span>
        <strong>{info?.field}</strong>
        <code>{info?.returnType}</code>
        {(info?.permissions.length || 0) > 0 && <span className="permission-chips">{info?.permissions.map((p) => <span className="permission-chip" key={p}><Icon name="lock" size={12} /> {p}</span>)}</span>}
      </div>
      {operation.operationType === 'subscription' && (streams ? (
        <p className="gql-note" role="status">
          A subscription stays open and receives results. Start it in Streams, where it can be stopped at any time.{' '}
          <button type="button" className="button button-secondary" disabled={blockers.length > 0}
            onClick={() => { requestSubscription({ query, variables: customQuery === null ? JSON.stringify(typed.variables, null, 2) : variablesText, operationName: '' }); }}>Subscribe in Streams</button>
        </p>
      ) : <p className="gql-warning" role="status">Subscriptions need streaming support, which is turned off in this build. The request will be sent as a normal POST.</p>)}
      <div className="gql-columns">
        <div className="gql-col gql-col-arguments"><h4>Arguments</h4><ArgumentsForm schema={schema} args={args} form={form} errors={typed.errors} onChange={setForm} /></div>
        <div className="gql-col gql-col-document"><h4>Document</h4>
          <DocumentPreview query={query} custom={customQuery !== null} onEdit={setCustomQuery} onReset={() => setCustomQuery(null)} includeTypename={includeTypename} onTypename={setIncludeTypename} />
          <details className="gql-fold" open>
            <summary>Variables</summary>
            <VariablesEditor text={variablesText} onText={applyVariablesText} unknownKeys={unknownKeys} />
          </details>
        </div>
        <div className="gql-col gql-col-fields"><h4>Fields</h4>
          {schema ? <SelectionTree tree={tree} selection={selection} locks={locks} onChange={setSelection} maxFields={selectionOptions.maxFields} /> : <p className="gql-warning">The schema was not saved with this catalog, so fields cannot be listed. Edit the document by hand.</p>}
        </div>
      </div>
      <SchemaPanel result={schemaResult} busy={busy} onFetch={() => onRun({ introspect: true })} />
      {pagination && (
        <div className="gql-paging" role="group" aria-label="Paging">
          <button type="button" className="button button-secondary" disabled={busy || blockers.length > 0 || responseBody == null} title={responseBody == null ? 'Send the request first.' : undefined} onClick={goToNextPage}>Next page</button>
          <button type="button" className="button button-secondary" disabled={busy || blockers.length > 0} onClick={() => onRun({ fetchAll: true, paginate: pagination })}>Fetch all (max {FETCH_ALL_MAX_PAGES} pages)</button>
          {pagingNote && <span className="gql-hint" role="status">{pagingNote}</span>}
          {needsPageInfo && <span className="gql-warning">To page through results, include pageInfo {'{'} hasNextPage endCursor {'}'} in the fields.</span>}
        </div>
      )}
      {guardWarnings.length > 0 && <ul className="gql-guard" role="status" aria-label="Query size warnings" data-testid="graphql-guard">{guardWarnings.map((w) => <li key={w.id}>{w.message}</li>)}</ul>}
      {blockers.length > 0 && <ul className="gql-problems" role="alert" aria-label="Fix before sending">{blockers.map((b) => <li key={b}>{b}</li>)}</ul>}
    </section>
  );
}
