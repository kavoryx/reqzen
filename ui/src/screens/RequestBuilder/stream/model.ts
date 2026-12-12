// Pure helpers for the Streams dialog (step S62): the address, how an event reads, and the status line. No React here, so they are tested alone.
export type StreamProtocol = 'websocket' | 'sse' | 'grpc' | 'subscription';
export type SubscriptionTransport = 'websocket' | 'sse';

export interface StreamEvent {
  seq: number;
  at: number;
  type: 'open' | 'message' | 'sent' | 'close' | 'error' | 'reconnecting' | string;
  data?: string;
  binary?: boolean;
  size?: number;
  truncated?: boolean;
  event?: string;
  id?: string;
  by?: string;
  clean?: boolean;
  code?: number;
  reason?: string;
  kind?: string;
  message?: string;
  attempt?: number;
  inMs?: number;
  status?: number;
  headers?: Record<string, string>;
}

export interface StreamPoll {
  ok?: boolean;
  state?: 'connecting' | 'open' | 'closed';
  events?: StreamEvent[];
  last?: number;
  missed?: number;
  dropped?: number;
  sent?: number;
  received?: number;
  gone?: boolean;
  problems?: string[];
}

export const BUFFER_EVENTS = 10000;
export const VISIBLE_EVENTS = 200;
export const DURATIONS: Array<{ ms: number; label: string }> = [
  { ms: 60_000, label: '1 minute' }, { ms: 300_000, label: '5 minutes' }, { ms: 600_000, label: '10 minutes' },
  { ms: 1_800_000, label: '30 minutes' }, { ms: 3_600_000, label: '1 hour' },
];

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

/** The scheme a stream of this kind uses for an environment address: http becomes ws, https becomes wss. */
export function streamBase(baseUrl: string, protocol: StreamProtocol): string {
  const trimmed = String(baseUrl || '').replace(/\/+$/, '');
  if (protocol === 'sse' || protocol === 'grpc') return trimmed;
  return trimmed.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
}

/** A path ("/ws/echo") joins the environment address; a full address is used as typed. */
export function buildAddress(baseUrl: string, protocol: StreamProtocol, typed: string): string {
  const text = String(typed || '').trim();
  if (!text) return '';
  if (SCHEME.test(text)) return text;
  return `${streamBase(baseUrl, protocol)}/${text.replace(/^\/+/, '')}`;
}

/** "Name: value" lines to an object. A line without a colon is skipped. */
export function parseHeaderLines(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const at = line.indexOf(':');
    if (at > 0) out[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return out;
}

/** Keeps the newest `capacity` events, as the main process does. Returns the new list and how many fell off. */
export function appendEvents(list: StreamEvent[], incoming: StreamEvent[], capacity = BUFFER_EVENTS): { events: StreamEvent[]; dropped: number } {
  if (!incoming.length) return { events: list, dropped: 0 };
  const merged = list.concat(incoming);
  const over = Math.max(0, merged.length - capacity);
  return { events: over ? merged.slice(over) : merged, dropped: over };
}

export type Direction = 'in' | 'out' | 'note';
export function directionOf(event: StreamEvent): Direction {
  if (event.type === 'message') return 'in';
  if (event.type === 'sent') return 'out';
  return 'note';
}

const GRPC_STATUS = ['OK', 'CANCELLED', 'UNKNOWN', 'INVALID_ARGUMENT', 'DEADLINE_EXCEEDED', 'NOT_FOUND', 'ALREADY_EXISTS', 'PERMISSION_DENIED', 'RESOURCE_EXHAUSTED', 'FAILED_PRECONDITION', 'ABORTED', 'OUT_OF_RANGE', 'UNIMPLEMENTED', 'INTERNAL', 'UNAVAILABLE', 'DATA_LOSS', 'UNAUTHENTICATED'];
export function grpcStatusName(code: number | undefined): string { return code !== undefined && GRPC_STATUS[code] ? GRPC_STATUS[code] : `status ${code}`; }

export function closeText(event: StreamEvent, protocol: StreamProtocol = 'websocket'): string {
  if (protocol === 'subscription') {
    if (event.by === 'user') return 'Stopped by you.';
    if (event.by === 'limit') return 'Stopped at the maximum duration.';
    if (event.clean === false) return event.reason || 'The subscription ended without completing.';
    if (event.code && event.code !== 1000) return `The server closed the connection (code ${event.code})${event.reason ? `: ${event.reason}` : '.'}`;
    return 'The subscription completed.';
  }
  if (protocol === 'grpc') {
    if (event.by === 'user') return 'Stopped by you.';
    if (event.by === 'limit') return 'Stopped at the deadline or the maximum duration.';
    const name = grpcStatusName(event.code);
    return `Finished with ${name}${event.code === 0 ? '.' : event.reason ? `: ${event.reason}` : '.'}`;
  }
  if (event.by === 'user') return 'Stopped by you.';
  if (event.by === 'limit') return 'Stopped at the maximum duration.';
  if (event.clean === false) return `The connection ended without a proper close${event.reason ? `: ${event.reason}` : '.'}`;
  return `The server closed the stream${event.code && event.code !== 1000 ? ` (code ${event.code})` : ''}${event.reason ? `: ${event.reason}` : '.'}`;
}

/** One line that says what an event is, for the list and for screen readers. */
export function eventSummary(event: StreamEvent, protocol: StreamProtocol = 'websocket'): string {
  switch (event.type) {
    case 'open': return `Connected${event.status ? ` (HTTP ${event.status})` : ''}.`;
    case 'message': return event.data ?? '';
    case 'sent': return event.data ?? '';
    case 'close': return closeText(event, protocol);
    case 'headers': return Object.entries(event.headers || {}).map(([k, v]) => `${k}: ${v}`).join('\n') || 'No headers.';
    case 'error': return event.message || 'The stream failed.';
    case 'reconnecting': return `Connection lost. Trying again in ${Math.round((event.inMs || 0) / 1000)} s (attempt ${event.attempt}).`;
    default: return event.type;
  }
}

export function statusLine(state: string, received: number, sent: number, last?: StreamEvent, protocol: StreamProtocol = 'websocket'): string {
  if (state === 'connecting') return 'Connecting…';
  if (state === 'open') return `Connected · ${received} received · ${sent} sent`;
  const ended = last && last.type === 'close' ? closeText(last, protocol) : last && last.type === 'error' ? last.message || 'The stream failed.' : 'Closed.';
  return `Closed · ${received} received · ${sent} sent · ${ended}`;
}

/** Which follow-up the main process is asking for, from its first problem. */
export function followUp(problems: string[] | undefined): 'http' | 'name' | null {
  const text = (problems && problems[0]) || '';
  if (/unencrypted HTTP/i.test(text)) return 'http';
  if (/Type the environment name exactly/i.test(text)) return 'name';
  return null;
}

export function timeLabel(at: number): string {
  const d = new Date(at);
  const pad = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}`;
}

// gRPC (step S63): what the page shows about a loaded schema and how a call is chosen.
export type GrpcKind = 'unary' | 'server-stream' | 'client-stream' | 'bidirectional';
export interface GrpcMethod { name: string; input: string; output: string; kind: GrpcKind; callClass: 'read' | 'write'; template: unknown }
export interface GrpcService { name: string; methods: GrpcMethod[] }
export interface SchemaReply { ok?: boolean; schemaId?: string; source?: string; services?: GrpcService[]; problems?: string[]; cancelled?: boolean }

export const KIND_LABEL: Record<GrpcKind, string> = {
  unary: 'one request, one response',
  'server-stream': 'one request, many responses',
  'client-stream': 'many requests, one response',
  bidirectional: 'many requests, many responses',
};
/** A call that takes more messages after the first: client-streaming and bidirectional. */
export const takesMoreMessages = (kind: GrpcKind | undefined): boolean => kind === 'client-stream' || kind === 'bidirectional';

export function findMethod(services: GrpcService[], service: string, rpc: string): GrpcMethod | undefined {
  const found = services.find((s) => s.name === service);
  return found ? found.methods.find((m) => m.name === rpc) : undefined;
}
export function templateText(method: GrpcMethod | undefined): string { return method ? JSON.stringify(method.template ?? {}, null, 2) : '{}'; }

/** Valid JSON, or the reason it is not, before anything is sent. */
export function checkJson(text: string): string | null {
  try { JSON.parse(text.trim() === '' ? '{}' : text); return null; } catch (error) { return `The message is not valid JSON: ${(error as Error).message}`; }
}
export function callNote(method: GrpcMethod | undefined, callClass: 'read' | 'write'): string {
  if (!method) return '';
  const assumed = method.callClass;
  const why = assumed === 'read' ? 'its name starts with Get or List' : 'its name does not start with Get or List';
  return callClass === assumed ? `Treated as a ${callClass}: ${why}. Change it if that is wrong.` : `You changed this from a ${assumed} to a ${callClass}.`;
}

// GraphQL subscriptions (step S64).
/** The address a subscription uses for an environment: ws or wss for the WebSocket form, http or https for the event-stream form. */
export function subscriptionAddress(baseUrl: string, transport: SubscriptionTransport, typed: string): string {
  return buildAddress(baseUrl, transport === 'sse' ? 'sse' : 'websocket', typed);
}
/** Lines like "token: abc" become connection parameters; a line without a colon is skipped. */
export function parseParamLines(text: string): Record<string, string> { return parseHeaderLines(text); }

/** The first problem with a subscription form that can be found without the server, or null. */
export function checkSubscription(query: string, variables: string): string | null {
  if (!query.trim()) return 'Enter a subscription.';
  if (!/^\s*(#[^\n]*\n\s*)*subscription\b/.test(query)) return 'This is not a subscription. Only a document that starts with "subscription" can be started here.';
  const invalid = variables.trim() ? checkJson(variables) : null;
  if (invalid) return invalid.replace('The message', 'The variables');
  if (variables.trim()) { try { const v = JSON.parse(variables); if (!v || typeof v !== 'object' || Array.isArray(v)) return 'The variables must be a JSON object.'; } catch { /* reported above */ } }
  return null;
}
