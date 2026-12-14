import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../../api/client.ts';
import { Dialog } from '../../../components/Dialog.tsx';
import { Field } from '../../../components/Field.tsx';
import type { Environment } from '../../../types/workspace.ts';
import {
  BUFFER_EVENTS, DURATIONS, KIND_LABEL, VISIBLE_EVENTS, appendEvents, buildAddress, callNote, checkJson, directionOf, eventSummary, findMethod, followUp,
  checkSubscription, parseHeaderLines, parseParamLines, statusLine, subscriptionAddress, takesMoreMessages, templateText, timeLabel,
} from './model.ts';
import type { GrpcService, SchemaReply, StreamEvent, StreamPoll, StreamProtocol, SubscriptionTransport } from './model.ts';
import type { SubscriptionDraft } from './handoff.ts';

type Reply = { ok?: boolean; id?: string; problems?: string[]; cancelled?: boolean; needsConfirmation?: boolean };
type Notify = (message: string, severity?: 'success' | 'error' | 'info') => void;

const POLL_MS = 250;

// The Streams dialog (step S62): open a WebSocket or an event stream in an environment, read what arrives, send messages, Stop, export.
// Everything is checked in the main process; this screen only asks, shows, and polls for new events.
export function StreamDialog({ environments, activeEnvironmentId, accessToken, draft, onClose, onNotify }: {
  environments: Environment[];
  activeEnvironmentId: string;
  accessToken: string;
  /** A subscription handed over by the GraphQL builder. It fills the form; nothing is sent until Connect. */
  draft?: SubscriptionDraft | null;
  onClose: () => void;
  onNotify: Notify;
}) {
  const enabled = environments.filter((e) => e.enabled !== false);
  const envId = (e: Environment) => e.environmentId || e.id || '';
  const [protocol, setProtocol] = useState<StreamProtocol>(draft ? 'subscription' : 'websocket');
  const [environmentId, setEnvironmentId] = useState(() => envId(enabled.find((e) => envId(e) === activeEnvironmentId) || enabled[0] || ({} as Environment)));
  const [address, setAddress] = useState('');
  const [headers, setHeaders] = useState('');
  const [useToken, setUseToken] = useState(false);
  const [minutes, setMinutes] = useState(600_000);
  const [reconnect, setReconnect] = useState(false);
  const [problems, setProblems] = useState<string[]>([]);
  const [ask, setAsk] = useState<'http' | 'name' | null>(null);
  const [confirmName, setConfirmName] = useState('');
  const [allowHttp, setAllowHttp] = useState(false);
  const [protoText, setProtoText] = useState('');
  const [schemaId, setSchemaId] = useState('');
  const [services, setServices] = useState<GrpcService[]>([]);
  const [schemaNote, setSchemaNote] = useState('');
  const [serviceName, setServiceName] = useState('');
  const [rpcName, setRpcName] = useState('');
  const [request, setRequest] = useState('{}');
  const [callClass, setCallClass] = useState<'read' | 'write'>('read');
  const [deadline, setDeadline] = useState(30);
  const [subTransport, setSubTransport] = useState<SubscriptionTransport>('websocket');
  const [subQuery, setSubQuery] = useState(draft ? draft.query : '');
  const [subVariables, setSubVariables] = useState(draft ? draft.variables : '');
  const [subOperation, setSubOperation] = useState(draft ? draft.operationName : '');
  const [subParams, setSubParams] = useState('');

  const [streamId, setStreamId] = useState('');
  const [state, setState] = useState<'idle' | 'connecting' | 'open' | 'closed'>('idle');
  const [events, setEvents] = useState<StreamEvent[]>([]);
  const [dropped, setDropped] = useState(0);
  const [counts, setCounts] = useState({ received: 0, sent: 0 });
  const [message, setMessage] = useState('');
  const [binary, setBinary] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const idRef = useRef('');
  const sinceRef = useRef(0);
  const environment = enabled.find((e) => envId(e) === environmentId);

  // Poll for new events while a stream exists. The cursor is the last sequence number read.
  useEffect(() => {
    if (!streamId) return undefined;
    let alive = true;
    const tick = async () => {
      const reply = await api.pollStream({ id: streamId, since: sinceRef.current, limit: 500 }) as StreamPoll;
      if (!alive) return;
      if (reply.gone) { setState('closed'); return; }
      if (reply.events && reply.events.length) {
        sinceRef.current = reply.last ?? sinceRef.current;
        const next = appendEvents(eventsRef.current, reply.events);
        eventsRef.current = next.events;
        setEvents(next.events);
        setDropped((d) => d + next.dropped);
      }
      setCounts({ received: reply.received ?? 0, sent: reply.sent ?? 0 });
      if (reply.state) setState(reply.state);
    };
    const timer = window.setInterval(() => { void tick().catch(() => {}); }, POLL_MS);
    void tick().catch(() => {});
    return () => { alive = false; window.clearInterval(timer); };
  }, [streamId]);
  const eventsRef = useRef<StreamEvent[]>([]);

  // Closing the dialog stops the stream and lets it go.
  useEffect(() => () => { if (idRef.current) { void api.stopStream(idRef.current).then(() => api.releaseStream(idRef.current)).catch(() => {}); } }, []);

  const method = findMethod(services, serviceName, rpcName);
  // A document handed over later (the dialog was already open) replaces what is in the form.
  useEffect(() => {
    if (!draft) return;
    setProtocol('subscription'); setSubQuery(draft.query); setSubVariables(draft.variables); setSubOperation(draft.operationName); setProblems([]);
  }, [draft]);
  const applySchema = (reply: SchemaReply) => {
    if (!reply.ok || !reply.schemaId) { if (!reply.cancelled) setProblems(reply.problems || ['The schema could not be loaded.']); return; }
    const list = reply.services || [];
    setProblems([]); setSchemaId(reply.schemaId); setServices(list);
    const first = list[0]; const firstMethod = first && first.methods[0];
    setServiceName(first ? first.name : ''); setRpcName(firstMethod ? firstMethod.name : '');
    setRequest(templateText(firstMethod)); setCallClass(firstMethod ? firstMethod.callClass : 'read');
    setSchemaNote(`${list.reduce((n, sv) => n + sv.methods.length, 0)} methods in ${list.length} service${list.length === 1 ? '' : 's'}, from ${reply.source === 'reflection' ? 'server reflection' : 'your .proto files'}.`);
  };
  const chooseMethod = (service: string, rpc: string) => {
    const next = findMethod(services, service, rpc);
    setServiceName(service); setRpcName(rpc); setRequest(templateText(next)); if (next) setCallClass(next.callClass);
  };
  const loadText = async () => { applySchema(await api.loadGrpcProto({ files: { 'schema.proto': protoText } }) as SchemaReply); };
  const importFiles = async () => { applySchema(await api.importGrpcProto() as SchemaReply); };
  const discover = async () => {
    if (!environment) { setProblems(['Choose an environment.']); return; }
    applySchema(await api.reflectGrpc({
      url: environment.baseUrl, environmentId: envId(environment), environmentName: environment.name, token: useToken ? accessToken : '', noAuth: !useToken,
      metadata: parseHeaderLines(headers), confirmEnvironment: confirmName, confirmInsecure: allowHttp,
    }) as SchemaReply);
  };

  const connect = useCallback(async (extra: { confirmInsecure?: boolean } = {}) => {
    if (!environment) { setProblems(['Choose an environment.']); return; }
    const url = protocol === 'grpc' ? environment.baseUrl : protocol === 'subscription' ? subscriptionAddress(environment.baseUrl, subTransport, address || '/graphql') : buildAddress(environment.baseUrl, protocol, address);
    if (!url) { setProblems(['Enter an address or a path.']); return; }
    if (protocol === 'subscription') {
      const invalid = checkSubscription(subQuery, subVariables);
      if (invalid) { setProblems([invalid]); return; }
    }
    if (protocol === 'grpc') {
      if (!schemaId || !method) { setProblems(['Load a .proto file or find the schema with server reflection first, then choose a method.']); return; }
      const invalid = checkJson(request);
      if (invalid) { setProblems([invalid]); return; }
    }
    if (idRef.current) { await api.stopStream(idRef.current).catch(() => {}); await api.releaseStream(idRef.current).catch(() => {}); }
    setProblems([]); setAsk(null);
    const reply = await (protocol === 'subscription' ? api.openStream({
      protocol, url, environmentId: envId(environment), environmentName: environment.name, transport: subTransport, query: subQuery, variables: subVariables.trim() || '{}',
      operationName: subOperation, connectionParams: parseParamLines(subParams), headers: parseHeaderLines(headers), token: useToken ? accessToken : '', noAuth: !useToken,
      confirmEnvironment: confirmName, maxDurationMs: minutes, bufferEvents: BUFFER_EVENTS, confirmInsecure: extra.confirmInsecure === true || allowHttp,
    }) : protocol === 'grpc' ? api.openStream({
      protocol, url, environmentId: envId(environment), environmentName: environment.name, schemaId, service: serviceName, rpc: rpcName, message: request.trim() || '{}',
      metadata: parseHeaderLines(headers), callClass, deadlineMs: deadline * 1000, token: useToken ? accessToken : '', noAuth: !useToken,
      confirmEnvironment: confirmName, confirmInsecure: extra.confirmInsecure === true || allowHttp,
    }) : api.openStream({
      protocol, url, environmentId: envId(environment), environmentName: environment.name, headers: parseHeaderLines(headers),
      token: useToken ? accessToken : '', noAuth: !useToken, confirmEnvironment: confirmName, maxDurationMs: minutes,
      bufferEvents: BUFFER_EVENTS, reconnect: protocol === 'sse' && reconnect, confirmInsecure: extra.confirmInsecure === true || allowHttp,
    })) as Reply;
    if (!reply.ok || !reply.id) { setProblems(reply.problems || ['The stream could not be opened.']); setAsk(followUp(reply.problems)); return; }
    idRef.current = reply.id; sinceRef.current = 0; eventsRef.current = []; setEvents([]); setDropped(0); setCounts({ received: 0, sent: 0 });
    setState('connecting'); setStreamId(reply.id);
  }, [accessToken, address, allowHttp, callClass, confirmName, deadline, environment, headers, method, minutes, protocol, reconnect, request, rpcName, schemaId, serviceName, subOperation, subParams, subQuery, subTransport, subVariables, useToken]);

  const stop = async () => { if (idRef.current) await api.stopStream(idRef.current); };
  const finishSending = async () => { if (idRef.current) await api.endStream(idRef.current); };
  const send = async () => {
    if (!idRef.current || !message) return;
    const reply = await api.sendStreamMessage({ id: idRef.current, data: message, binary: protocol === 'grpc' ? false : binary, confirmEnvironment: confirmName }) as Reply;
    if (!reply.ok) { setProblems(reply.problems || ['The message could not be sent.']); setAsk(followUp(reply.problems)); return; }
    setProblems([]); setAsk(null); setMessage('');
  };
  const exportAs = async (format: 'ndjson' | 'text') => {
    if (!idRef.current) return;
    const reply = await api.exportStream({ id: idRef.current, format }) as Reply & { events?: number };
    if (reply.ok) onNotify(`Exported ${reply.events ?? 0} events.`, 'success');
    else if (!reply.cancelled) onNotify((reply.problems && reply.problems[0]) || 'The stream could not be exported.', 'error');
  };

  const active = state === 'connecting' || state === 'open';
  const last = events[events.length - 1];
  const shown = showAll ? events.slice(-2000) : events.slice(-VISIBLE_EVENTS);

  return (
    <Dialog title="Streams" detail="Open a WebSocket, an event stream or a gRPC call in one of your environments. Nothing is sent until you press Connect." onClose={onClose} className="stream-dialog">
      <div className="stream-body">
        <form className="stream-form" onSubmit={(event) => { event.preventDefault(); void connect(); }} aria-label="Stream settings">
          <div className="field" role="group" aria-label="Protocol">
            <span>Protocol</span>
            <div className="segmented-control">
              <button type="button" className={protocol === 'websocket' ? 'selected' : ''} aria-pressed={protocol === 'websocket'} disabled={active} onClick={() => setProtocol('websocket')}>WebSocket</button>
              <button type="button" className={protocol === 'sse' ? 'selected' : ''} aria-pressed={protocol === 'sse'} disabled={active} onClick={() => setProtocol('sse')}>Server-Sent Events</button>
              <button type="button" className={protocol === 'grpc' ? 'selected' : ''} aria-pressed={protocol === 'grpc'} disabled={active} onClick={() => setProtocol('grpc')}>gRPC</button>
              <button type="button" className={protocol === 'subscription' ? 'selected' : ''} aria-pressed={protocol === 'subscription'} disabled={active} onClick={() => setProtocol('subscription')}>GraphQL subscription</button>
            </div>
          </div>
          <Field label="Environment">
            <select value={environmentId} disabled={active} onChange={(e) => setEnvironmentId(e.target.value)}>
              {enabled.map((e) => <option key={envId(e)} value={envId(e)}>{e.name}{e.production ? ' (protected)' : ''}</option>)}
            </select>
          </Field>
          {protocol === 'subscription' ? (
            <fieldset className="stream-schema">
              <legend>Subscription</legend>
              <div className="field" role="group" aria-label="Transport">
                <span>Transport</span>
                <div className="segmented-control">
                  <button type="button" className={subTransport === 'websocket' ? 'selected' : ''} aria-pressed={subTransport === 'websocket'} disabled={active} onClick={() => setSubTransport('websocket')}>WebSocket</button>
                  <button type="button" className={subTransport === 'sse' ? 'selected' : ''} aria-pressed={subTransport === 'sse'} disabled={active} onClick={() => setSubTransport('sse')}>Event stream</button>
                </div>
              </div>
              <Field label="Address" hint={environment ? `A path joins ${environment.baseUrl}. The usual path is /graphql.` : undefined}>
                <input value={address} disabled={active} onChange={(e) => setAddress(e.target.value)} placeholder="/graphql" autoComplete="off" spellCheck={false} />
              </Field>
              <Field label="Subscription" hint="Only a document that starts with subscription can be started here. It only receives.">
                <textarea value={subQuery} disabled={active} onChange={(e) => setSubQuery(e.target.value)} rows={5} spellCheck={false} placeholder={'subscription { orderUpdated { id status } }'} />
              </Field>
              <Field label="Variables" hint="A JSON object. Leave empty for none.">
                <textarea value={subVariables} disabled={active} onChange={(e) => setSubVariables(e.target.value)} rows={2} spellCheck={false} />
              </Field>
              <Field label="Operation name" hint="Only needed when the document has more than one subscription.">
                <input value={subOperation} disabled={active} onChange={(e) => setSubOperation(e.target.value)} autoComplete="off" spellCheck={false} />
              </Field>
              {subTransport === 'websocket' && (
                <Field label="Connection parameters" hint="One per line, in name: value format. Sent once when the connection starts (often a token). They count as a credential.">
                  <textarea value={subParams} disabled={active} onChange={(e) => setSubParams(e.target.value)} rows={2} spellCheck={false} autoComplete="off" />
                </Field>
              )}
            </fieldset>
          ) : protocol === 'grpc' ? (
            <fieldset className="stream-schema">
              <legend>Schema</legend>
              <Field label="Proto text" hint="Paste a .proto file, or import files. Imports are found next to the chosen files.">
                <textarea value={protoText} disabled={active} onChange={(e) => setProtoText(e.target.value)} rows={4} spellCheck={false} placeholder={'syntax = "proto3";'} />
              </Field>
              <div className="stream-toolbar">
                <button type="button" className="secondary-button" disabled={active || !protoText.trim()} onClick={() => { void loadText(); }}>Load pasted text</button>
                <button type="button" className="secondary-button" disabled={active} onClick={() => { void importFiles(); }}>Import .proto files</button>
                <button type="button" className="secondary-button" disabled={active} onClick={() => { void discover(); }}>Discover with server reflection</button>
              </div>
              {schemaNote && <p className="stream-note">{schemaNote}</p>}
              {services.length > 0 && (
                <>
                  <Field label="Service">
                    <select value={serviceName} disabled={active} onChange={(e) => { const sv = services.find((x) => x.name === e.target.value); chooseMethod(e.target.value, sv && sv.methods[0] ? sv.methods[0].name : ''); }}>
                      {services.map((sv) => <option key={sv.name} value={sv.name}>{sv.name}</option>)}
                    </select>
                  </Field>
                  <Field label="Method" hint={method ? `${KIND_LABEL[method.kind]} · ${method.input} to ${method.output}` : undefined}>
                    <select value={rpcName} disabled={active} onChange={(e) => chooseMethod(serviceName, e.target.value)}>
                      {(services.find((sv) => sv.name === serviceName)?.methods || []).map((m) => <option key={m.name} value={m.name}>{m.name}</option>)}
                    </select>
                  </Field>
                  <Field label="Request message" hint="JSON. A starting message is filled in from the schema.">
                    <textarea value={request} disabled={active} onChange={(e) => setRequest(e.target.value)} rows={5} spellCheck={false} />
                  </Field>
                  <Field label="This call is a" hint={callNote(method, callClass)}>
                    <select value={callClass} disabled={active} onChange={(e) => setCallClass(e.target.value as 'read' | 'write')}>
                      <option value="read">Read</option>
                      <option value="write">Write</option>
                    </select>
                  </Field>
                </>
              )}
            </fieldset>
          ) : (
          <Field label="Address" hint={environment ? `A path joins ${environment.baseUrl}. A full address must be in the same environment.` : undefined}>
            <input value={address} disabled={active} onChange={(e) => setAddress(e.target.value)} placeholder={protocol === 'websocket' ? '/ws/updates' : '/events'} autoComplete="off" spellCheck={false} />
          </Field>
          )}
          <Field label={protocol === 'grpc' ? 'Metadata' : 'Headers'} hint="One per line, in Name: value format.">
            <textarea value={headers} disabled={active} onChange={(e) => setHeaders(e.target.value)} rows={2} spellCheck={false} />
          </Field>
          <div className="stream-options">
            <label className="check-row"><input type="checkbox" checked={useToken} disabled={active || !accessToken} onChange={(e) => setUseToken(e.target.checked)} /> Send my access token{accessToken ? '' : ' (none entered)'}</label>
            {protocol === 'grpc' ? (
              <Field label="Deadline (seconds)" hint="The call is cancelled when this runs out.">
                <input type="number" min={1} max={3600} value={deadline} disabled={active} onChange={(e) => setDeadline(Math.max(1, Math.min(3600, Math.floor(Number(e.target.value) || 30))))} />
              </Field>
            ) : (
              <Field label="Stop automatically after">
                <select value={minutes} disabled={active} onChange={(e) => setMinutes(Number(e.target.value))}>
                  {DURATIONS.map((d) => <option key={d.ms} value={d.ms}>{d.label}</option>)}
                </select>
              </Field>
            )}
            {protocol === 'sse' && <label className="check-row"><input type="checkbox" checked={reconnect} disabled={active} onChange={(e) => setReconnect(e.target.checked)} /> Reconnect if the connection is lost (off by default)</label>}
          </div>
          {problems.length > 0 && (
            <div className="stream-problems" role="alert">
              {problems.map((p) => <p key={p}>{p}</p>)}
              {ask === 'http' && <button type="button" className="secondary-button" onClick={() => { setAllowHttp(true); void connect({ confirmInsecure: true }); }}>Connect over HTTP anyway</button>}
              {ask === 'name' && <Field label="Environment name"><input value={confirmName} onChange={(e) => setConfirmName(e.target.value)} autoComplete="off" spellCheck={false} /></Field>}
            </div>
          )}
          <div className="stream-actions">
            <button type="submit" className="primary-button" disabled={active}>Connect</button>
            <button type="button" className="secondary-button" disabled={!active} onClick={() => { void stop(); }}>Stop</button>
          </div>
        </form>

        {state !== 'idle' && (
          <section className="stream-live" aria-label="Stream">
            <p className="stream-status" role="status">{statusLine(state, counts.received, counts.sent, last, protocol)}</p>
            <div className="stream-toolbar">
              <button type="button" className="secondary-button" onClick={() => { void exportAs('ndjson'); }}>Export JSON lines</button>
              <button type="button" className="secondary-button" onClick={() => { void exportAs('text'); }}>Export as text</button>
              <button type="button" className="secondary-button" onClick={() => { eventsRef.current = []; setEvents([]); }}>Clear view</button>
            </div>
            {dropped > 0 && <p className="stream-note">The newest {BUFFER_EVENTS.toLocaleString()} events are kept. {dropped.toLocaleString()} older ones were dropped.</p>}
            {events.length > VISIBLE_EVENTS && <p className="stream-note">{showAll ? 'Showing the newest 2,000 events.' : `Showing the newest ${VISIBLE_EVENTS} of ${events.length.toLocaleString()} events.`} <button type="button" className="link-button" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Show fewer' : 'Show more'}</button></p>}
            <ol className="stream-events" aria-label="Events" tabIndex={0}>
              {shown.map((event) => (
                <li key={event.seq} className={`stream-event stream-${event.type} stream-${directionOf(event)}`}>
                  <time>{timeLabel(event.at)}</time>
                  <span className="stream-kind">{event.type === 'message' ? (event.event && event.event !== 'message' ? event.event : 'received') : event.type === 'sent' ? 'sent' : event.type}</span>
                  <pre>{eventSummary(event, protocol)}</pre>
                  {event.truncated && <small>Cut at the start of a {event.size?.toLocaleString()}-byte message.</small>}
                </li>
              ))}
            </ol>
            {(protocol === 'websocket' || (protocol === 'grpc' && takesMoreMessages(method?.kind))) && (
              <form className="stream-composer" onSubmit={(event) => { event.preventDefault(); void send(); }} aria-label="Send a message">
                <Field label="Message" hint={protocol === 'grpc' ? 'JSON. Each message is one more request on the open call.' : 'Every message you send counts as a write.'}>
                  <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={2} disabled={state !== 'open'} spellCheck={false} />
                </Field>
                {protocol === 'websocket' && <label className="check-row"><input type="checkbox" checked={binary} onChange={(e) => setBinary(e.target.checked)} disabled={state !== 'open'} /> Binary (base64)</label>}
                <button type="submit" className="primary-button" disabled={state !== 'open' || !message}>Send message</button>
                {protocol === 'grpc' && <button type="button" className="secondary-button" disabled={state !== 'open'} onClick={() => { void finishSending(); }}>Finish sending</button>}
              </form>
            )}
          </section>
        )}
      </div>
    </Dialog>
  );
}
