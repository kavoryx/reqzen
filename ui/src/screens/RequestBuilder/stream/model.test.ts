import test from 'node:test';
import assert from 'node:assert/strict';
import { appendEvents, buildAddress, callNote, checkJson, checkSubscription, closeText, eventSummary, findMethod, followUp, grpcStatusName, parseHeaderLines, statusLine, streamBase, subscriptionAddress, takesMoreMessages, templateText } from './model.ts';

test('addresses: a path joins the environment, with ws for WebSocket and http for events; a full address is kept', () => {
  assert.equal(streamBase('http://127.0.0.1:8080/', 'websocket'), 'ws://127.0.0.1:8080');
  assert.equal(streamBase('https://api.example.test', 'websocket'), 'wss://api.example.test');
  assert.equal(streamBase('https://api.example.test/', 'sse'), 'https://api.example.test');
  assert.equal(buildAddress('http://h:1', 'websocket', '/ws/echo'), 'ws://h:1/ws/echo');
  assert.equal(buildAddress('http://h:1', 'sse', 'sse/events?a=1'), 'http://h:1/sse/events?a=1');
  assert.equal(buildAddress('http://h:1', 'websocket', 'wss://other.test/x'), 'wss://other.test/x');
  assert.equal(buildAddress('http://h:1', 'websocket', '   '), '');
});

test('header lines become an object; lines without a colon are skipped', () => {
  assert.deepEqual(parseHeaderLines('X-A: 1\n bad line\nX-B:two:parts\r\n:nope'), { 'X-A': '1', 'X-B': 'two:parts' });
});

test('the event list keeps the newest events and counts what fell off', () => {
  const make = (n: number) => Array.from({ length: n }, (_, i) => ({ seq: i + 1, at: 0, type: 'message', data: String(i + 1) }));
  const first = appendEvents(make(5), [], 10);
  assert.equal(first.dropped, 0);
  const next = appendEvents(make(8), [{ seq: 9, at: 0, type: 'message' }, { seq: 10, at: 0, type: 'message' }, { seq: 11, at: 0, type: 'message' }], 10);
  assert.equal(next.events.length, 10);
  assert.equal(next.dropped, 1);
  assert.equal(next.events[0].seq, 2);
});

test('events read in plain words', () => {
  assert.equal(eventSummary({ seq: 1, at: 0, type: 'open', status: 101 }), 'Connected (HTTP 101).');
  assert.equal(eventSummary({ seq: 1, at: 0, type: 'message', data: 'hi' }), 'hi');
  assert.equal(closeText({ seq: 1, at: 0, type: 'close', by: 'user' }), 'Stopped by you.');
  assert.equal(closeText({ seq: 1, at: 0, type: 'close', by: 'limit' }), 'Stopped at the maximum duration.');
  assert.match(closeText({ seq: 1, at: 0, type: 'close', by: 'server', clean: false, reason: 'dropped' }), /without a proper close: dropped/);
  assert.match(closeText({ seq: 1, at: 0, type: 'close', by: 'server', clean: true, code: 1001, reason: 'going away' }), /closed the stream \(code 1001\): going away/);
  assert.match(eventSummary({ seq: 1, at: 0, type: 'reconnecting', attempt: 2, inMs: 3000 }), /3 s \(attempt 2\)/);
});

test('the status line follows the state', () => {
  assert.equal(statusLine('connecting', 0, 0), 'Connecting…');
  assert.equal(statusLine('open', 3, 1), 'Connected · 3 received · 1 sent');
  assert.equal(statusLine('closed', 3, 1, { seq: 1, at: 0, type: 'close', by: 'user' }), 'Closed · 3 received · 1 sent · Stopped by you.');
  assert.match(statusLine('closed', 0, 0, { seq: 1, at: 0, type: 'error', message: 'refused' }), /refused/);
});

test('the follow-ups the main process can ask for are recognised', () => {
  assert.equal(followUp(['Confirm sending credentials or sensitive data over unencrypted HTTP.']), 'http');
  assert.equal(followUp(['Type the environment name exactly to confirm: Fixture.']), 'name');
  assert.equal(followUp(['Choose an enabled environment.']), null);
  assert.equal(followUp(undefined), null);
});

const method = { name: 'GetItem', input: 'demo.v1.GetRequest', output: 'demo.v1.Item', kind: 'unary' as const, callClass: 'read' as const, template: { id: '' } };
const services = [{ name: 'demo.v1.Shop', methods: [method, { ...method, name: 'Chat', kind: 'bidirectional' as const, callClass: 'write' as const }] }];

test('gRPC: names gRPC status codes and words the finish line', () => {
  assert.equal(grpcStatusName(0), 'OK');
  assert.equal(grpcStatusName(14), 'UNAVAILABLE');
  assert.equal(grpcStatusName(99), 'status 99');
  assert.equal(closeText({ seq: 1, at: 0, type: 'close', code: 0 }, 'grpc'), 'Finished with OK.');
  assert.equal(closeText({ seq: 1, at: 0, type: 'close', code: 5, reason: 'no such item' }, 'grpc'), 'Finished with NOT_FOUND: no such item');
  assert.equal(closeText({ seq: 1, at: 0, type: 'close', by: 'user', code: 1 }, 'grpc'), 'Stopped by you.');
});

test('gRPC: finds a method, builds a starting message and says which kinds take more messages', () => {
  assert.equal(findMethod(services, 'demo.v1.Shop', 'Chat')?.kind, 'bidirectional');
  assert.equal(findMethod(services, 'demo.v1.Shop', 'Nope'), undefined);
  assert.equal(templateText(method), '{\n  "id": ""\n}');
  assert.equal(templateText(undefined), '{}');
  assert.deepEqual(['unary', 'server-stream', 'client-stream', 'bidirectional'].map((k) => takesMoreMessages(k as 'unary')), [false, false, true, true]);
});

test('gRPC: checks the JSON before anything is sent and explains the assumed class', () => {
  assert.equal(checkJson(''), null);
  assert.equal(checkJson('{"id":"1"}'), null);
  assert.match(String(checkJson('{oops')), /not valid JSON/);
  assert.match(callNote(method, 'read'), /Treated as a read: its name starts with Get or List/);
  assert.match(callNote(method, 'write'), /changed this from a read to a write/);
  assert.equal(callNote(undefined, 'read'), '');
});

test('gRPC: shows an address for gRPC as the environment address and lists headers on the event list', () => {
  assert.equal(streamBase('http://127.0.0.1:50051/', 'grpc'), 'http://127.0.0.1:50051');
  assert.equal(eventSummary({ seq: 1, at: 0, type: 'headers', headers: { 'content-type': 'application/grpc' } }, 'grpc'), 'content-type: application/grpc');
});


test('subscription: the address follows the transport, and the form is checked before anything is sent', () => {
  assert.equal(subscriptionAddress('http://127.0.0.1:4000/', 'websocket', '/graphql'), 'ws://127.0.0.1:4000/graphql');
  assert.equal(subscriptionAddress('https://api.example.test', 'websocket', 'graphql'), 'wss://api.example.test/graphql');
  assert.equal(subscriptionAddress('https://api.example.test', 'sse', '/graphql/stream'), 'https://api.example.test/graphql/stream');
  assert.equal(subscriptionAddress('http://x.test', 'sse', 'ws://elsewhere.test/graphql'), 'ws://elsewhere.test/graphql');
  assert.equal(checkSubscription('subscription { a }', ''), null);
  assert.equal(checkSubscription('# note\nsubscription Orders { a }', '{"n":1}'), null);
  assert.match(String(checkSubscription('', '')), /Enter a subscription/);
  assert.match(String(checkSubscription('query { a }', '')), /not a subscription/);
  assert.match(String(checkSubscription('mutation { a }', '')), /not a subscription/);
  assert.match(String(checkSubscription('subscription { a }', '{oops')), /variables is not valid JSON|variables/i);
  assert.match(String(checkSubscription('subscription { a }', '[1]')), /must be a JSON object/);
});

test('subscription: the last line says how it ended', () => {
  assert.equal(closeText({ seq: 1, at: 0, type: 'close', by: 'server', clean: true }, 'subscription'), 'The subscription completed.');
  assert.equal(closeText({ seq: 1, at: 0, type: 'close', by: 'user', clean: true }, 'subscription'), 'Stopped by you.');
  assert.equal(closeText({ seq: 1, at: 0, type: 'close', by: 'server', clean: false, reason: 'The server reported errors for this subscription.' }, 'subscription'), 'The server reported errors for this subscription.');
  assert.equal(closeText({ seq: 1, at: 0, type: 'close', by: 'server', clean: true, code: 4403, reason: 'Forbidden' }, 'subscription'), 'The server closed the connection (code 4403): Forbidden');
});
