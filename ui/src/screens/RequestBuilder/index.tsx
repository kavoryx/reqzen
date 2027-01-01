// Moved out of App.tsx (steps S06/S07). Code is unchanged; only `export` and imports were added.
import type { ReactNode } from 'react';
import { api } from '../../api/client';
import { Icon } from '../../components/Icon/index.tsx';
import { useContextMenu } from '../../components/ContextMenu/index.tsx';
import { describeRunResult } from '../../lib/runAnnouncement.ts';
import { largeNotice, largePreviewText, readLargeResponse } from '../../lib/largeResponse.ts';
import { DiffList } from './DiffList.tsx';
import { CapturePanel } from './CapturePanel.tsx';
import { ScriptPanel } from './ScriptPanel.tsx';
import { PolicyFields } from './PolicyFields.tsx';
import { DataRunPanel } from './DataRunPanel.tsx';
import { AuthFields } from './AuthFields.tsx';
import { authLabels, curlLines, setRequestAuth, useRequestAuth, type AuthKind } from '../../state/requestAuth.ts';
import { restoreTemplates } from '../../lib/dynamicTemplates.ts';
import { arrayOf, errorMessage, record } from '../../bridge';
import { AutoGrowTextarea } from '../../components/AutoGrowTextarea.tsx';
import { MethodBadge } from '../../components/Badge.tsx';
import { confirmAction } from '../../components/ConfirmDialog/index.tsx';
import { Button } from '../../components/Button.tsx';
import { OperationCustomFields } from '../../components/CustomFieldDialog.tsx';
import { Menu } from '../../components/Menu.tsx';
import { Field } from '../../components/Field.tsx';
import { jsonProperties, prettyXml, shellQuote, xmlProperties } from '../../lib/format.ts';
import { effectiveBodyMediaType, graphqlBodyValue } from '../../lib/requestBody.ts';
import { resultError } from '../../lib/results.ts';
import { requestBuilderParameters, routeUrl } from '../../lib/snapshot.ts';
import type { CustomFieldDefinition, GraphqlSchema, Operation } from '../../types/api.ts';
import type { RequestBodyDefinition } from '../../types/request.ts';
import type { Severity } from '../../types/ui.ts';
import type { Environment, Library, TokenType, Variable } from '../../types/workspace.ts';
import { RequestBodyEditor } from './RequestBodyEditor.tsx';
import { GraphqlBuilder } from './graphql/GraphqlBuilder.tsx';
import { GraphqlResult } from './graphql/GraphqlResult.tsx';
import type { GuardThresholds } from '../../lib/graphql/guards.ts';
import type { SendOptions } from '../../lib/graphql/pagination.ts';
import type { SchemaFetchResult } from '../../lib/graphql/drift.ts';
import { useRequestHistory } from './useRequestHistory.ts';
import { useRequestResize } from './useRequestResize.ts';
import { useRequestToken } from './useRequestToken.ts';
import { UseResponseValueDialog } from './UseResponseValueDialog.tsx';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';

export function RequestDialog({
  operation,
  workspaceId,
  tokenTypes,
  environments,
  activeEnvironmentId,
  onEnvironment,
  token,
  onToken,
  useAccessToken,
  onUseAccessToken,
  values,
  onValues,
  requestDocument,
  onRequestDocument,
  onApplyRequestDocument,
  requestPlanningBusy,
  headers,
  onHeaders,
  body,
  onBody,
  graphqlSchema = null,
  onGraphqlBlockers,
  showHeaderParameters,
  response,
  onVariablesSaved,
  onNotify,
  busy,
  isFavourite,
  collections,
  onFavourite,
  onHide,
  onAddToCollection,
  onSend,
  onCancel,
  graphqlGuards,
  schemaResult,
  documentationBusy,
  onDocument,
  customFields,
  onSaveCustomFields,
  onClose,
  sendShortcut,
  tabBar = null,
  onHelp,
}: {
  operation: Operation;
  workspaceId: string;
  tokenTypes: TokenType[];
  environments: Environment[];
  activeEnvironmentId: string;
  onEnvironment: (id: string) => void;
  token: string;
  onToken: (token: string) => void;
  useAccessToken: boolean;
  onUseAccessToken: (use: boolean) => void;
  values: Record<string, string>;
  onValues: (values: Record<string, string>) => void;
  requestDocument: string;
  onRequestDocument: (document: string) => void;
  onApplyRequestDocument: () => void;
  requestPlanningBusy: boolean;
  headers: string;
  onHeaders: (headers: string) => void;
  body: RequestBodyDefinition;
  onBody: (body: RequestBodyDefinition) => void;
  graphqlSchema?: GraphqlSchema | null;
  onGraphqlBlockers?: (problems: string[]) => void;
  showHeaderParameters: boolean;
  response: Record<string, unknown> | null;
  onVariablesSaved: (variables: Variable[]) => void;
  onNotify: (message: string, severity?: Severity) => void;
  busy: boolean;
  isFavourite: boolean;
  collections: Library['collections'];
  onFavourite: () => void;
  onHide: () => void;
  onAddToCollection: (collectionId: string) => void;
  onSend: (options?: SendOptions) => void;
  onCancel: () => void;
  graphqlGuards: GuardThresholds;
  schemaResult: SchemaFetchResult | null;
  documentationBusy: boolean;
  onDocument: () => void;
  customFields: CustomFieldDefinition[];
  onSaveCustomFields: (values: Record<string, string>) => Promise<boolean>;
  onClose: () => void;
  sendShortcut: string;
  /** The open-request tabs, shown above the header when more than one request is open. */
  tabBar?: ReactNode;
  /** Opens the help explanation for an error code. */
  onHelp?: (code: string) => void;
}) {
  const environment = environments.find((item) => (item.id || item.environmentId) === activeEnvironmentId);
  const [responseView, setResponseView] = useState<'raw' | 'json' | 'xml'>('raw');
  const [valueToUse, setValueToUse] = useState<{ path: string; value: unknown; segments?: string[] } | null>(null);
  const closeValueDialog = useCallback(() => setValueToUse(null), []);
  const historyMenu = useContextMenu();
  const { historyOpen, setHistoryOpen, historyScope, setHistoryScope, historyEntries, historyQuery, setHistoryQuery, historyPage, setHistoryPage, historyTotal, selectedHistory, setSelectedHistory, historyBusy, historyError, setHistoryError, propertyStatus, setPropertyStatus, compareHistory, setCompareHistory, historyButtonRef, refreshHistory, selectHistory, pinHistory, deleteHistory } = useRequestHistory({ operation, workspaceId, response, valueToUse });
  const requestAuth = useRequestAuth();
  const requestAuthRef = useRef(requestAuth);
  requestAuthRef.current = requestAuth;
  const { selectedTokenTypeId, setSelectedTokenTypeId, generatingToken, tokenStatus, generateToken, copyToken } = useRequestToken({ tokenTypes, environment, useAccessToken, token, onToken });
  const { requestSplit, setRequestSplit, requestWidth, setRequestWidth, requestRight, setRequestRight, requestHeight, setRequestHeight, requestBottom, setRequestBottom, resizeStart, widthResizeStart, splitResizeStart, requestPanelRef, maximumRequestHeight, minimumRequestHeight, maximumRequestWidth, minimumRequestWidth, availableRequestHeight, resizeRequest, startRequestResize, resizeRequestWidth, startRequestWidthResize, resizeRequestSplit, startRequestSplitResize } = useRequestResize();
  const parameters = requestBuilderParameters(operation, showHeaderParameters);
  const bodyMethod = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(operation.httpMethod);
  const isGraphql = operation.protocol === 'graphql';
  const [graphqlBlockers, setGraphqlBlockersState] = useState<string[]>([]);
  const setGraphqlBlockers = useCallback((problems: string[]) => { setGraphqlBlockersState(problems); onGraphqlBlockers?.(problems); }, [onGraphqlBlockers]);
  const requestUrl = routeUrl(operation, environment, Object.fromEntries(parameters.filter((parameter) =>
    parameter.in === 'path').map((parameter) => [parameter.name, values[parameter.name] || `{${parameter.name}}`])));
  const displayedResult = selectedHistory?.response || response;
  const resultProblems = arrayOf<string>(displayedResult?.problems);
  const largeResponse = readLargeResponse(displayedResult);
  const [largeMessage, setLargeMessage] = useState('');
  const rawResponse = displayedResult
    ? largeResponse && typeof displayedResult.body === 'string' ? largePreviewText(displayedResult.body, largeResponse)
      : typeof displayedResult.body === 'string' ? displayedResult.body : JSON.stringify(displayedResult.body ?? displayedResult, null, 2)
    : '';
  const formattedJson = useMemo(() => {
    if (!displayedResult || readLargeResponse(displayedResult)) return null;
    try {
      return JSON.stringify(typeof displayedResult.body === 'string'
        ? JSON.parse(displayedResult.body)
        : displayedResult.body ?? displayedResult, null, 2);
    } catch {
      return null;
    }
  }, [displayedResult]);
  const responseProperties = useMemo(() => {
    if (formattedJson === null) {
      const items = rawResponse.trim().startsWith('<') ? xmlProperties(rawResponse) : [];
      return { items, limited: items.length >= 500 };
    }
    try {
      return jsonProperties(JSON.parse(formattedJson));
    } catch {
      return { items: [], limited: false };
    }
  }, [formattedJson, rawResponse]);
  const formattedXml = useMemo(() => rawResponse.trim().startsWith('<') ? prettyXml(rawResponse) : null, [rawResponse]);
  useEffect(() => {
    setResponseView(formattedJson !== null ? 'json' : formattedXml !== null ? 'xml' : 'raw');
  }, [formattedJson, formattedXml]);
  const displayedResponse = responseView === 'json' ? formattedJson || rawResponse
    : responseView === 'xml' ? formattedXml || rawResponse
      : rawResponse;
  const curlCommand = useMemo(() => {
    const query = new URLSearchParams();
    for (const parameter of parameters.filter((item) => item.in === 'query' && values[item.name])) {
      query.set(parameter.name, values[parameter.name]);
    }
    const urlWithQuery = `${requestUrl}${query.size > 0 ? `${requestUrl.includes('?') ? '&' : '?'}${query.toString()}` : ''}`;
    const lines = [`curl -X ${operation.httpMethod} ${shellQuote(urlWithQuery)}`];
    if (useAccessToken) lines.push(`  -H 'Authorization: Bearer <TOKEN>'`);
    lines.push(...curlLines(requestAuthRef.current));
    for (const [name, value] of Object.entries(Object.fromEntries(headers.split(/\r?\n/).map((line) => {
      const separator = line.indexOf(':');
      return separator > 0 ? [line.slice(0, separator).trim(), line.slice(separator + 1).trim()] as const : null;
    }).filter((entry): entry is readonly [string, string] => entry !== null)))) {
      if (body.mode === 'multipart' && name.toLowerCase() === 'content-type') continue;
      lines.push(`  -H ${shellQuote(`${name}: ${value}`)}`);
    }
    for (const parameter of parameters.filter((item) => item.in === 'header' && values[item.name])) {
      lines.push(`  -H ${shellQuote(`${parameter.name}: ${values[parameter.name]}`)}`);
    }
    const curlContentType = effectiveBodyMediaType(body);
    if (curlContentType && body.mode !== 'multipart' && !Object.keys(Object.fromEntries(headers.split(/\r?\n/).flatMap((line) => {
      const separator = line.indexOf(':');
      return separator > 0 ? [[line.slice(0, separator).trim().toLowerCase(), '']] : [];
    }))).includes('content-type')) {
      lines.push(`  -H ${shellQuote(`Content-Type: ${curlContentType}`)}`);
    }
    if (body.mode === 'raw' && body.value) lines.push(`  --data-raw ${shellQuote(body.value)}`);
    if (body.mode === 'form-urlencoded') {
      for (const field of body.fields.filter((field) => field.enabled && field.key)) {
        lines.push(`  --data-urlencode ${shellQuote(`${field.key}=${field.value}`)}`);
      }
    }
    if (body.mode === 'graphql') lines.push(`  --data-raw ${shellQuote(graphqlBodyValue(body))}`);
    if (body.mode === 'multipart') {
      for (const field of body.multipartFields.filter((field) => field.enabled && field.key)) {
        lines.push(`  --form ${shellQuote(field.kind === 'file' ? `${field.key}=@${field.file?.name || '<choose-file>'}` : `${field.key}=${field.value}`)}`);
      }
    }
    if (body.mode === 'binary') lines.push(`  --data-binary ${shellQuote(`@${body.file?.name || '<choose-file>'}`)}`);
    return lines.join(' \\\n');
  }, [body, headers, operation.httpMethod, parameters, requestUrl, requestAuth, useAccessToken, values]);
  // Destructive and file-writing actions on saved runs ask first, with the shared confirmation (step S51).
  const clearHistory = async (target: 'request' | 'workspace') => {
    const yes = await confirmAction({
      title: target === 'request' ? 'Clear the history of this API?' : 'Clear the history of this workspace?',
      what: target === 'request' ? `Every saved run of ${operation.httpMethod} ${operation.pathTemplate}, including pinned runs` : 'Every saved run in this workspace, including pinned runs',
      where: 'This computer',
      consequence: 'The runs are permanently removed. This cannot be undone.',
      confirmLabel: 'Clear history',
      tone: 'destructive',
    });
    if (!yes) return;
    try {
      const result = await api.clearRequestHistory({ workspaceId, ...(target === 'request' ? { operationId: operation.operationId } : {}) });
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      setHistoryPage(0);
      setSelectedHistory(null);
      void refreshHistory();
      onNotify('Request history cleared.', 'success');
    } catch (error: unknown) { setHistoryError(`Could not clear history: ${errorMessage(error)}`); }
  };
  const confirmAndDelete = async () => {
    const yes = await confirmAction({
      title: 'Delete this saved run?',
      what: selectedHistory ? `The saved run of ${selectedHistory.operation.method} ${selectedHistory.operation.path || selectedHistory.operation.summary || 'this request'} from ${new Date(selectedHistory.createdAt).toLocaleString()}` : 'The saved run',
      where: 'This computer',
      environment: selectedHistory?.environmentName || undefined,
      consequence: 'The run is permanently removed. This cannot be undone.',
      confirmLabel: 'Delete saved run',
      tone: 'destructive',
    });
    if (yes) void deleteHistory();
  };
  const confirmAndExport = async () => {
    if (!selectedHistory) return;
    const yes = await confirmAction({
      title: 'Export this saved run to a file?',
      what: `The saved run of ${selectedHistory.operation.method} ${selectedHistory.operation.path || selectedHistory.operation.summary || 'this request'}`,
      where: 'A file you choose on this computer',
      environment: selectedHistory.environmentName || undefined,
      consequence: 'Redaction may miss private data. Review the entry before sharing the file.',
      confirmLabel: 'Choose file…',
      tone: 'caution',
    });
    if (!yes) return;
    try {
      const result = record(await api.exportRequestHistory(selectedHistory.id));
      if (result.cancelled === true) return;
      const problem = resultError(result);
      if (problem) throw new Error(problem);
      onNotify('History exported.', 'success');
    } catch (error: unknown) { onNotify(`Could not export history: ${errorMessage(error)}`, 'error'); }
  };
  const [copyState, setCopyState] = useState<'idle' | 'response' | 'curl'>('idle');
  const [authOpen, setAuthOpen] = useState(true);
  const [copyError, setCopyError] = useState('');
  const copyText = async (value: string, kind: 'response' | 'curl') => {
    setCopyError('');
    const done = () => { setCopyState(kind); window.setTimeout(() => setCopyState('idle'), 1800); };
    try {
      await navigator.clipboard.writeText(value);
      done();
      return;
    } catch { /* the browser clipboard can refuse (no permission, window not focused): try the older copy command below */ }
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const area = document.createElement('textarea');
    area.value = value;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    let copied = false;
    try { copied = document.execCommand('copy'); } catch { copied = false; }
    area.remove();
    opener?.focus();
    if (copied) { done(); return; }
    setCopyState('idle');
    setCopyError(kind === 'curl' ? 'Could not copy the cURL command automatically. Select it below and copy it.' : 'Could not copy automatically. Select the text and copy it.');
  };
  // The cURL command is shown and can be copied whether or not the request has produced a response, so a failing request can still be reproduced.
  const curlPanel = (
    <>
      <div className="curl-copy-panel">
        <div><strong>cURL command</strong><small>Token values are represented as &lt;TOKEN&gt; for safety.</small></div>
        <Button type="button" onClick={() => { void copyText(curlCommand, 'curl'); }}>{copyState === 'curl' ? 'Copied' : 'Copy cURL'}</Button>
      </div>
      {copyError && <p className="field-error" role="alert">{copyError}</p>}
      <pre className="curl-preview" tabIndex={0} aria-label="cURL command">{curlCommand}</pre>
    </>
  );
  return (
    <div className="request-scrim" role="presentation" onMouseDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section
        ref={requestPanelRef}
        className="request-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="request-title"
        style={{
          ...(requestWidth === null ? {} : { width: `${requestWidth}px` }),
          ...(requestRight > 0 ? { marginRight: `${requestRight}px` } : {}),
          ...(requestHeight === null ? {} : { height: `${requestHeight}px` }),
          ...(requestBottom > 0 ? { marginBottom: `${requestBottom}px` } : {}),
        }}
      >
        <div
          className="request-width-resizer request-width-resizer-left"
          role="separator"
          aria-label="Resize request builder from left"
          aria-orientation="vertical"
          aria-valuemin={minimumRequestWidth()}
          aria-valuemax={maximumRequestWidth()}
          aria-valuenow={requestWidth ?? Math.min(960, maximumRequestWidth())}
          tabIndex={0}
          onPointerDown={(event) => startRequestWidthResize(event, 'left')}
          onPointerMove={resizeRequestWidth}
          onPointerUp={() => { widthResizeStart.current = null; }}
          onPointerCancel={() => { widthResizeStart.current = null; }}
          onDoubleClick={() => { setRequestWidth(null); setRequestRight(0); }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const current = requestPanelRef.current?.getBoundingClientRect().width ?? 960;
            setRequestWidth(Math.min(maximumRequestWidth(), Math.max(minimumRequestWidth(), current + (event.key === 'ArrowLeft' ? 32 : -32))));
          }}
        />
        <div
          className="request-height-resizer"
          role="separator"
          aria-label="Resize request builder height"
          aria-orientation="horizontal"
          aria-valuemin={minimumRequestHeight()}
          aria-valuemax={availableRequestHeight()}
          aria-valuenow={requestHeight ?? Math.min(820, maximumRequestHeight())}
          tabIndex={0}
          onPointerDown={(event) => startRequestResize(event, 'top')}
          onPointerMove={resizeRequest}
          onPointerUp={() => { resizeStart.current = null; }}
          onPointerCancel={() => { resizeStart.current = null; }}
          onDoubleClick={() => { setRequestHeight(null); setRequestBottom(0); }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            const current = requestHeight ?? requestPanelRef.current?.getBoundingClientRect().height ?? 820;
            setRequestHeight(Math.min(availableRequestHeight(), Math.max(minimumRequestHeight(), current + (event.key === 'ArrowUp' ? 32 : -32))));
          }}
        ><span aria-hidden="true" /></div>
        {tabBar}
        <header className="request-header">
          <div><p className="breadcrumb">CATALOG <span>/</span> {operation.serviceName.toUpperCase()}</p><h2 id="request-title">Request builder</h2></div>
          <button className="request-close-button" type="button" aria-label="Close request" onClick={onClose}>
            <span>Close</span><span aria-hidden="true"><Icon name="close" /></span>
          </button>
        </header>
        <div className="request-url-row">
          <MethodBadge method={operation.httpMethod} />
          <code>{requestUrl}</code>
          <Button variant="primary" disabled={busy || !environment || graphqlBlockers.length > 0} title={graphqlBlockers.length > 0 ? 'Fix the problems listed under the GraphQL builder first.' : undefined} onClick={() => onSend()}>{busy ? 'Sending…' : 'Send'} <span className="send-shortcut">{sendShortcut}</span></Button>
          {busy && <Button type="button" onClick={onCancel}>Cancel</Button>}
        </div>
        <div className="request-context"><strong>{operation.summary || operation.pathTemplate}</strong><span>{operation.description || 'Review the inputs below before sending.'}</span></div>
        <div
          className="request-content"
          style={{ '--request-column': `${requestSplit}fr`, '--response-column': `${100 - requestSplit}fr` } as CSSProperties}
        >
          <section className="request-section">
            <div className="request-section-head">
              <div><h3>Request settings</h3><p>Values are used for this request only.</p></div>
              <div className="request-quick-actions">
                <button
                  type="button"
                  className={`request-favourite-button${isFavourite ? ' selected' : ''}`}
                  aria-pressed={isFavourite}
                  aria-label={isFavourite ? 'Remove from Favorites' : 'Add to Favorites'}
                  title={isFavourite ? 'Remove from Favorites' : 'Add to Favorites'}
                  onClick={onFavourite}
                >
                  <span aria-hidden="true"><Icon name={isFavourite ? 'star-filled' : 'star'} /></span>
                </button>
                <Menu className="request-action-menu">
                  <summary aria-label="More request actions" title="More request actions"><span aria-hidden="true">•••</span></summary>
                  <div className="request-action-menu-items" role="menu">
                    <button
                      type="button"
                      role="menuitem"
                      disabled={documentationBusy}
                      onClick={(event) => {
                        event.currentTarget.closest('details')?.removeAttribute('open');
                        onDocument();
                      }}
                    >
                      {documentationBusy ? 'Generating document…' : 'Generate document'}
                    </button>
                    <div className="overflow-divider" />
                    <button
                      type="button"
                      role="menuitem"
                      className="text-danger"
                      onClick={(event) => {
                        event.currentTarget.closest('details')?.removeAttribute('open');
                        onHide();
                      }}
                    >
                      Hide from catalog
                    </button>
                  </div>
                </Menu>
              </div>
            </div>
            <OperationCustomFields key={operation.operationId} operation={operation} definitions={customFields} onSave={onSaveCustomFields} />
            <Field label="Request builder document" hint="Paste or describe the request, then apply it to refresh recognized fields. Values are never sent automatically.">
              <AutoGrowTextarea
                className="request-document"
                rows={3}
                value={requestDocument}
                onChange={(event) => onRequestDocument(event.target.value)}
                placeholder="Describe the request and include any parameter values to use."
              />
            </Field>
            <div className="request-document-actions">
              <Button type="button" disabled={requestPlanningBusy || !requestDocument.trim()} onClick={onApplyRequestDocument}>
                {requestPlanningBusy ? 'Applying…' : 'Apply document'}
              </Button>
              <small>Uses local field recognition, with optional AI planning when enabled.</small>
            </div>
            <Field label="Environment">
              <select value={activeEnvironmentId} onChange={(event) => onEnvironment(event.target.value)}>
                <option value="">Choose an environment</option>
                {environments.filter((item) => item.enabled !== false).map((item) => <option value={item.id || item.environmentId} key={item.id || item.environmentId}>{item.name}{item.production ? ' · Production' : ''}</option>)}
              </select>
            </Field>
            {parameters.map((parameter) => (
              <Field key={`${parameter.in}-${parameter.name}`} label={parameter.name} required={parameter.required === true} hint={`${parameter.in} parameter${parameter.description ? ` · ${parameter.description}` : ''}`}>
                <input required={parameter.required === true} aria-required={parameter.required === true} value={values[parameter.name] || ''} onChange={(event) => onValues({ ...values, [parameter.name]: event.target.value })} placeholder={parameter.schema?.type || 'Enter a value'} />
              </Field>
            ))}
            <details
              className={`token-generator authentication-panel${useAccessToken ? ' authentication-enabled' : ''}`}
              open={authOpen}
              onToggle={(event) => setAuthOpen(event.currentTarget.open)}
            >
              <summary className="authentication-summary">
                <span className="authentication-icon" aria-hidden="true"><Icon name={useAccessToken ? 'key-filled' : 'key'} /></span>
                <span className="authentication-copy">
                  <strong>Authentication</strong>
                  <small>Secure credentials for this request only</small>
                </span>
                <span className={`authentication-state${useAccessToken || requestAuth.kind !== 'none' ? ' enabled' : ''}`}>{requestAuth.kind !== 'none' ? authLabels[requestAuth.kind] : useAccessToken ? 'Bearer' : 'None'}</span>
                <span className="authentication-chevron" aria-hidden="true"><Icon name="chevron-down" /></span>
              </summary>
              <div className="authentication-body">
                <div className="token-generator-controls authentication-controls">
                  <label className="authentication-control">
                    <span>Authentication type</span>
                    <select value={requestAuth.kind !== 'none' ? requestAuth.kind : useAccessToken ? 'bearer' : 'none'} onChange={(event) => {
                      const chosen = event.target.value;
                      const kind: AuthKind = ['basic', 'digest', 'apikey', 'sigv4'].includes(chosen) ? (chosen as AuthKind) : 'none';
                      setRequestAuth({ kind });
                      onUseAccessToken(kind === 'none' && chosen === 'bearer');
                    }}>
                      <option value="none">No authentication</option>
                      <option value="bearer">Bearer token</option>
                      <option value="basic">Basic</option>
                      <option value="digest">Digest</option>
                      <option value="apikey">API key</option>
                      <option value="sigv4">AWS Signature V4</option>
                    </select>
                  </label>
                  <label className="authentication-control">
                    <span>Token source</span>
                    <select value={selectedTokenTypeId} onChange={(event) => setSelectedTokenTypeId(event.target.value)} disabled={!useAccessToken || tokenTypes.length === 0}>
                      <option value="">{tokenTypes.length ? 'Choose token type' : 'No token types configured'}</option>
                      {tokenTypes.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                  </label>
                  <div className="authentication-generate">
                    <span aria-hidden="true">&nbsp;</span>
                    <Button type="button" onClick={() => { void generateToken(); }} disabled={!useAccessToken || !selectedTokenTypeId || !environment || generatingToken}>{generatingToken ? 'Generating…' : 'Generate token'}</Button>
                  </div>
                </div>
                {useAccessToken ? (
                  <label className="authentication-token-field">
                    <span>Access token</span>
                    <div className="token-input-row">
                      <input type="password" spellCheck={false} value={token} onChange={(event) => onToken(event.target.value)} autoComplete="off" placeholder="Paste an existing token or generate one above" />
                      <Button type="button" onClick={() => { void copyToken(); }} disabled={!token}>{tokenStatus === 'Access token copied.' ? 'Copied' : 'Copy'}</Button>
                    </div>
                  </label>
                ) : requestAuth.kind !== 'none' ? <AuthFields /> : <small className="token-status neutral">Reqzen will not add an Authorization header.</small>}
                {tokenStatus && <small className={tokenStatus.toLowerCase().includes('successfully') || tokenStatus.toLowerCase().includes('copied') ? 'token-status success' : 'token-status'}>{tokenStatus}</small>}
              </div>
            </details>
            <Field label="Additional headers" hint="One header per line, in Name: value format.">
              <textarea rows={3} value={headers} onChange={(event) => onHeaders(event.target.value)} placeholder="Accept: application/json" />
            </Field>
            {isGraphql && <GraphqlBuilder key={operation.operationId} operation={operation} schema={graphqlSchema} body={body} onBody={onBody} onBlockers={setGraphqlBlockers} guards={graphqlGuards} responseBody={displayedResult ? displayedResult.body : null} busy={busy} onRun={onSend} schemaResult={schemaResult} />}
            {!isGraphql && (bodyMethod || body.mode !== 'none') && <RequestBodyEditor method={operation.httpMethod} operation={operation} body={body} onChange={onBody} headers={headers} onError={(message) => onNotify(message, 'error')} />}
            <PolicyFields />
            <DataRunPanel disabled={busy || !environment} onRun={(dataRun) => onSend({ dataRun })} />
            <CapturePanel
              operationId={operation.operationId}
              environmentId={activeEnvironmentId}
              lastCaptures={response ? (record(response).captures as { names?: string[]; errors?: Array<{ name: string; error: string }> } | undefined) : null}
              previewInput={() => ({
                url: restoreTemplates(requestUrl),
                headers: Object.fromEntries(headers.split(/\r?\n/).map((line) => [line.slice(0, Math.max(0, line.indexOf(':'))).trim(), line.slice(line.indexOf(':') + 1).trim()]).filter(([name]) => name)),
                body,
              })}
            />
            <ScriptPanel
              operationId={operation.operationId}
              label={`${operation.httpMethod} ${operation.pathTemplate}`}
              lastRun={response ? (record(response).script as { pre?: unknown; post?: unknown } | undefined) : null}
            />
            {collections.length > 0 && (
              <Field label="Add to collection"><select value="" onChange={(event) => { if (event.target.value) onAddToCollection(event.target.value); }}>
                <option value="">Choose a collection</option>{collections.map((collection) => <option key={collection.id} value={collection.id}>{collection.name}</option>)}
              </select></Field>
            )}
          </section>
          <div
            className="request-pane-resizer"
            role="separator"
            aria-label="Resize request and response panes"
            aria-orientation="vertical"
            aria-valuemin={28}
            aria-valuemax={72}
            aria-valuenow={Math.round(requestSplit)}
            tabIndex={0}
            onPointerDown={startRequestSplitResize}
            onPointerMove={resizeRequestSplit}
            onPointerUp={() => { splitResizeStart.current = null; }}
            onPointerCancel={() => { splitResizeStart.current = null; }}
            onDoubleClick={() => setRequestSplit(52)}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              event.preventDefault();
              setRequestSplit((split) => Math.min(72, Math.max(28, split + (event.key === 'ArrowRight' ? 2 : -2))));
            }}
          ><span aria-hidden="true" /></div>
          <section className="response-section" aria-live="polite">
            <div className="request-section-head response-section-title">
              <div>
                <h3>{selectedHistory ? 'Historical response' : 'Response'}</h3>
                <p>{selectedHistory
                  ? `${selectedHistory.operation.method} ${selectedHistory.operation.path} · ${new Date(selectedHistory.createdAt).toLocaleString()}`
                  : response?.restored
                    ? 'Last execution restored with the request details from this API.'
                    : 'Results are redacted before they are shown.'}</p>
              </div>
              {/* Announces a finished request to a screen reader: the outcome and timing only, never the response itself. */}
              <span className="sr-only" role="status" aria-live="polite" data-testid="run-announcement">{selectedHistory ? '' : describeRunResult(response)}</span>
              <div className="response-heading-actions">
                {displayedResult && typeof displayedResult.status === 'number' && <span className={`response-status ${displayedResult.status >= 200 && displayedResult.status < 300 ? 'ok' : 'bad'}`}>{displayedResult.status} {displayedResult.status >= 200 && displayedResult.status < 300 ? 'OK' : 'Error'}</span>}
                <button ref={historyButtonRef} className="button button-secondary" type="button" onClick={() => setHistoryOpen((open) => !open)} aria-expanded={historyOpen}>History{historyTotal > 0 ? ` · ${historyTotal}` : ''}</button>
              </div>
            </div>
            {historyOpen && (
              <div className="request-history-panel">
                <div className="request-history-toolbar">
                  <label>Scope
                    <select value={historyScope} onChange={(event) => {
                      const next = event.target.value;
                      if (next === 'request' || next === 'workspace' || next === 'pinned' || next === 'all') setHistoryScope(next);
                      setHistoryPage(0);
                      setSelectedHistory(null);
                    }}>
                      <option value="request">This API</option><option value="workspace">Workspace</option><option value="pinned">Pinned</option><option value="all">All requests</option>
                    </select>
                  </label>
                  <button type="button" className="text-button" onClick={() => { void refreshHistory(); }} disabled={historyBusy}>{historyBusy ? 'Refreshing…' : 'Refresh'}</button>
                </div>
                <label className="history-search"><span className="sr-only">Search history</span><input type="search" value={historyQuery} onChange={(event) => { setHistoryQuery(event.target.value); setHistoryPage(0); }} placeholder="Search method, path, status, or environment" /></label>
                <div className="request-history-list" role="list" aria-label="Request history" onKeyDown={(event) => {
                  if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
                  const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.history-row'));
                  const index = buttons.indexOf(event.target as HTMLButtonElement);
                  if (index < 0) return;
                  event.preventDefault();
                  buttons[Math.max(0, Math.min(buttons.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1)))]?.focus();
                }}>
                  {selectedHistory && <button type="button" className="history-current-button" onClick={() => setSelectedHistory(null)}><span>←</span> Back to current response</button>}
                  {historyEntries.length === 0 ? <div className="history-empty">No saved runs yet.</div> : historyEntries.map((entry) => {
                    const status = entry.response?.status;
                    const statusClass = status && status >= 200 && status < 300 ? 'ok' : 'bad';
                    return (
                      <div role="listitem" key={entry.id}><button
                        type="button"
                        className={`history-row ${selectedHistory?.id === entry.id ? 'selected' : ''}`}
                        aria-pressed={selectedHistory?.id === entry.id}
                        onClick={() => { void selectHistory(entry.id); }}
                        {...historyMenu.bind(() => [
                          { id: 'open', label: 'Show this run', onSelect: () => { void selectHistory(entry.id); } },
                          { id: 'copy', label: 'Copy path', onSelect: () => { void navigator.clipboard?.writeText(entry.operation.path || '').catch(() => undefined); }, disabled: !entry.operation.path },
                        ])}
                      >
                        <span className={`history-status ${statusClass}`}>{status ?? 'Error'}</span>
                        <span className="history-row-copy">
                          <strong>{entry.operation.method} {entry.operation.path || entry.operation.summary || 'Request'}</strong>
                          <small>{new Date(entry.createdAt).toLocaleString()} · {entry.response?.durationMs ?? 0} ms{entry.environmentName ? ` · ${entry.environmentName}` : ''}</small>
                        </span>
                        {entry.pinned && <span title="Pinned" aria-label="Pinned"><Icon name="pin" /></span>}
                      </button></div>
                    );
                  })}
                </div>
                {historyMenu.menu}
                <nav className="history-pagination" aria-label="History pages">
                  <span>{historyTotal === 0 ? '0 results' : `${historyPage * 25 + 1}–${Math.min((historyPage + 1) * 25, historyTotal)} of ${historyTotal}`}</span>
                  <Button type="button" disabled={historyPage === 0 || historyBusy} onClick={() => setHistoryPage((page) => page - 1)}>Previous</Button>
                  <Button type="button" disabled={(historyPage + 1) * 25 >= historyTotal || historyBusy} onClick={() => setHistoryPage((page) => page + 1)}>Next</Button>
                </nav>
                <div className="history-actions">
                  <Button type="button" onClick={() => { void clearHistory('request'); }}>Clear this API…</Button>
                  <Button type="button" onClick={() => { void clearHistory('workspace'); }}>Clear workspace…</Button>
                </div>
                {historyError && <p className="history-error" role="alert">{historyError}</p>}
              </div>
            )}
            {busy && <div className="response-running-banner"><span className="spinner" />Waiting for the server… Previous results remain below.</div>}
            {displayedResult ? (
                <div className="response-result">
                  {resultProblems.length > 0 && <div className="problem-list">{resultProblems.map((problem) => <p key={problem}>{problem}</p>)}</div>}
                  {isGraphql && <GraphqlResult status={typeof displayedResult.status === 'number' ? displayedResult.status : null} body={displayedResult.body} resultClass={typeof (displayedResult as { resultClass?: unknown }).resultClass === 'string' ? (displayedResult as { resultClass: string }).resultClass : undefined} pagination={(displayedResult as { pagination?: { pages?: unknown; stoppedBecause?: unknown } }).pagination} />}
                  <div className="response-toolbar">
                    <div className="segmented-control compact-segments" role="group" aria-label="Response format">
                      <button type="button" className={responseView === 'raw' ? 'selected' : ''} onClick={() => setResponseView('raw')}>Raw</button>
                      <button type="button" disabled={formattedJson === null} className={responseView === 'json' ? 'selected' : ''} onClick={() => setResponseView('json')}>JSON pretty</button>
                      <button type="button" disabled={formattedXml === null} className={responseView === 'xml' ? 'selected' : ''} onClick={() => setResponseView('xml')}>XML pretty</button>
                    </div>
                    <Button type="button" onClick={() => { void copyText(displayedResponse, 'response'); }}>{copyState === 'response' ? 'Copied' : 'Copy response'}</Button>
                    {typeof response?.code === 'string' && response.code.startsWith('E_') && onHelp && <Button type="button" onClick={() => onHelp(String(response.code))}>Why is this happening?</Button>}
                  </div>
                  {typeof displayedResult.durationMs === 'number' && <p className="response-meta">{displayedResult.durationMs} ms{typeof displayedResult.sizeBytes === 'number' ? ` · ${displayedResult.sizeBytes.toLocaleString()} bytes` : ''}</p>}
                  {largeResponse && (
                    <div className="large-response" role="status">
                      <p>{largeNotice(largeResponse)}</p>
                      <div className="large-response-actions">
                        <Button type="button" onClick={() => { void api.saveLargeResponse(largeResponse.id).then((value) => setLargeMessage(record(value).ok === true || record(value).cancelled === true ? '' : arrayOf<string>(record(value).problems)[0] || 'The response could not be saved.')); }}>Save to file</Button>
                        <Button type="button" onClick={() => { void api.openLargeResponse(largeResponse.id).then((value) => setLargeMessage(record(value).ok === true ? '' : arrayOf<string>(record(value).problems)[0] || 'The response could not be opened.')); }}>Open externally</Button>
                      </div>
                      {largeMessage && <p className="large-response-error">{largeMessage}</p>}
                    </div>
                  )}
                  {typeof (displayedResult as { resolvedUrl?: unknown }).resolvedUrl === 'string' && (
                    <p className="response-meta" role="status">The server answered 404 for the address as written, so Reqzen sent this request to {(displayedResult as { resolvedUrl: string }).resolvedUrl}. Reqzen will use that form next time.</p>
                  )}
                  {Array.isArray((displayedResult as { retries?: unknown }).retries) && ((displayedResult as { retries: Array<{ attempt: number; reason: string; waitedMs: number }> }).retries).length > 0 && (
                    <div className="retry-list" role="status">
                      <p className="response-meta">Tried {((displayedResult as { retries: unknown[] }).retries).length + 1} times.</p>
                      <ul aria-label="Retries">{((displayedResult as { retries: Array<{ attempt: number; reason: string; waitedMs: number }> }).retries).map((item) => <li key={item.attempt}>Try {item.attempt} failed ({item.reason}); waited {item.waitedMs} ms.</li>)}</ul>
                    </div>
                  )}
                  <pre className="response-body">{displayedResponse}</pre>
                  {(responseProperties.items.length > 0 || responseProperties.limited) && (
                    <details className="response-properties">
                      <summary>Reuse a response value</summary>
                      <div className="response-property-list">
                        {responseProperties.items.map((property) => (
                          <div className="response-property-row" key={property.path}>
                            <code>{property.path}{/token|secret|password|credential|api.?key/i.test(property.path) ? ' · sensitive' : ''}</code>
                            <span title={String(property.value)}>{String(property.value)}</span>
                            <div>
                              <button type="button" className="text-button" disabled={String(property.value).includes('[REDACTED]')} onClick={() => {
                                const text = typeof property.value === 'string' ? property.value : JSON.stringify(property.value);
                                void navigator.clipboard.writeText(text).then(() => setPropertyStatus('Value copied.'))
                                  .catch((error: unknown) => setPropertyStatus(`Could not copy value: ${errorMessage(error)}`));
                              }}>Copy</button>
                              <button type="button" className="text-button" disabled={String(property.value).includes('[REDACTED]')} onClick={() => setValueToUse(property)}>Use</button>
                            </div>
                            {responseProperties.limited && <p className="field-hint">Only the first response properties are shown here to keep the app responsive. The complete response remains above.</p>}
                          </div>
                        ))}
                      </div>
                      {propertyStatus && <p className="history-property-status" role="status">{propertyStatus}</p>}
                    </details>
                  )}
                  {selectedHistory && (
                    <div className="history-actions">
                      <Button type="button" disabled={!response} onClick={() => setCompareHistory((open) => !open)} aria-expanded={compareHistory}>{compareHistory ? 'Close comparison' : 'Compare with current'}</Button>
                      <Button type="button" onClick={() => { void confirmAndExport(); }}>Export…</Button>
                      <Button type="button" onClick={() => { void pinHistory(); }}>{selectedHistory.pinned ? 'Unpin' : 'Pin'}</Button>
                      <Button type="button" variant="danger" onClick={() => { void confirmAndDelete(); }}>Delete…</Button>
                    </div>
                  )}
                  {selectedHistory && compareHistory && response && (
                    <>
                    <DiffList
                      beforeBody={rawResponse} afterBody={typeof response.body === 'string' ? response.body : JSON.stringify(response.body ?? response, null, 2)}
                      beforeStatus={selectedHistory.response?.status ?? null} afterStatus={typeof response.status === 'number' ? response.status : null}
                      beforeHeaders={selectedHistory.response?.headers} afterHeaders={record(response.headers) as Record<string, string>}
                    />
                    <div className="history-comparison">
                      <div><strong>Historical</strong><pre>{rawResponse}</pre></div>
                      <div><strong>Current</strong><pre>{typeof response.body === 'string' ? response.body : JSON.stringify(response.body ?? response, null, 2)}</pre></div>
                    </div>
                    </>
                  )}
                  {selectedHistory?.request && (
                    <details className="stored-request-details">
                      <summary>Stored request</summary>
                      <pre>{JSON.stringify(selectedHistory.request, null, 2)}</pre>
                    </details>
                  )}
                  {curlPanel}
                </div>
              ) : (
                <>
                  {busy ? <div className="response-placeholder"><span className="spinner" />Waiting for the server…</div>
                    : <div className="response-placeholder"><span className="response-placeholder-icon"><Icon name="arrow-up-right" size={20} /></span><strong>Ready when you are</strong><p>Review the request, then select Send.</p></div>}
                  <div className="response-result curl-standalone">{curlPanel}</div>
                </>
              )}
          </section>
        </div>
        <div
          className="request-height-resizer request-height-resizer-bottom"
          role="separator"
          aria-label="Resize request builder height from bottom"
          aria-orientation="horizontal"
          aria-valuemin={minimumRequestHeight()}
          aria-valuemax={maximumRequestHeight() - requestBottom}
          aria-valuenow={requestHeight ?? Math.min(820, maximumRequestHeight())}
          tabIndex={0}
          onPointerDown={(event) => startRequestResize(event, 'bottom')}
          onPointerMove={resizeRequest}
          onPointerUp={() => { resizeStart.current = null; }}
          onPointerCancel={() => { resizeStart.current = null; }}
          onDoubleClick={() => { setRequestHeight(null); setRequestBottom(0); }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            const current = requestHeight ?? requestPanelRef.current?.getBoundingClientRect().height ?? 820;
            const requestedDelta = event.key === 'ArrowDown' ? 32 : -32;
            const nextBottom = Math.min(maximumRequestHeight() - minimumRequestHeight(), Math.max(0, requestBottom - requestedDelta));
            const appliedDelta = requestBottom - nextBottom;
            setRequestBottom(nextBottom);
            setRequestHeight(Math.min(maximumRequestHeight() - nextBottom,
              Math.max(minimumRequestHeight(), current + appliedDelta)));
          }}
        ><span aria-hidden="true" /></div>
        <div
          className="request-width-resizer request-width-resizer-right"
          role="separator"
          aria-label="Resize request builder from right"
          aria-orientation="vertical"
          aria-valuemin={minimumRequestWidth()}
          aria-valuemax={maximumRequestWidth()}
          aria-valuenow={requestWidth ?? Math.min(960, maximumRequestWidth())}
          tabIndex={0}
          onPointerDown={(event) => startRequestWidthResize(event, 'right')}
          onPointerMove={resizeRequestWidth}
          onPointerUp={() => { widthResizeStart.current = null; }}
          onPointerCancel={() => { widthResizeStart.current = null; }}
          onDoubleClick={() => { setRequestWidth(null); setRequestRight(0); }}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const current = requestPanelRef.current?.getBoundingClientRect().width ?? 960;
            setRequestWidth(Math.min(maximumRequestWidth(), Math.max(minimumRequestWidth(), current + (event.key === 'ArrowRight' ? 32 : -32))));
          }}
        />
      </section>
      {valueToUse && (
        <UseResponseValueDialog
          sourcePath={valueToUse.path}
          sourceSegments={valueToUse.segments}
          sourceWorkspaceId={selectedHistory?.workspaceId ?? workspaceId}
          sourceOperationId={selectedHistory?.operationId ?? operation.operationId}
          environmentId={environment?.environmentId || environment?.id || ''}
          environmentName={environment?.name || ''}
          value={valueToUse.value}
          parameters={parameters.map((parameter) => parameter.name)}
          allowBody={bodyMethod}
          body={body.value}
          headers={headers}
          onValues={onValues}
          values={values}
          onBody={(value) => onBody({ ...body, mode: 'raw', value })}
          onHeaders={onHeaders}
          onVariablesSaved={onVariablesSaved}
          onNotify={onNotify}
          onClose={closeValueDialog}
        />
      )}
    </div>
  );
}
