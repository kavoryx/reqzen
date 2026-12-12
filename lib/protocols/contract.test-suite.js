// The checks every protocol handler must pass. A test file calls runContractSuite once per handler.
// It is plain functions over node:test and node:assert so a new handler (WebSocket, SSE, gRPC) is added by one more call.

/**
 * @param {{ test: Function, assert: object, handler: object, fixtures: object }} options
 * fixtures: {
 *   inputs: the inputs buildRequest takes,
 *   operation: a sample operation,
 *   classify: [{ request, expected }],            // what classify must say, with the reason in `why`
 *   response: { status, headers, body },          // a normal response the fake transport returns
 *   successClass: the class a normal response must get,
 * }
 */
function runContractSuite({ test, assert, handler, fixtures }) {
  const label = (name) => `contract [${handler.id}]: ${name}`;
  const collect = async (iterable) => { const out = []; for await (const event of iterable) out.push(event); return out; };
  const fakeTransport = (behaviour) => {
    const calls = [];
    return { calls, send: async (request, options) => { calls.push({ request, options }); return behaviour(request, options); } };
  };

  test(label('has the whole shape'), () => {
    assert.equal(typeof handler.id, 'string');
    for (const name of ['describeOperation', 'buildRequest', 'classify', 'execute', 'classifyResult', 'confirmationMethod']) {
      assert.equal(typeof handler[name], 'function', `${handler.id}.${name}`);
    }
  });

  test(label('buildRequest is pure: same answer twice, input untouched, no transport needed'), () => {
    const before = JSON.stringify(fixtures.inputs);
    const first = handler.buildRequest(fixtures.operation, fixtures.inputs);
    const second = handler.buildRequest(fixtures.operation, fixtures.inputs);
    assert.deepEqual(first, second);
    assert.equal(JSON.stringify(fixtures.inputs), before);
    assert.ok(first && typeof first.method === 'string' && typeof first.url === 'string');
  });

  test(label('classification: read, write, destructive or stream, never anything else'), () => {
    for (const { request, expected, why } of fixtures.classify) {
      const got = handler.classify(request);
      assert.ok(['read', 'write', 'destructive', 'stream'].includes(got), `${got} is not a class`);
      assert.equal(got, expected, why || JSON.stringify(request));
    }
  });

  test(label('the confirmation method agrees with the class: reads are GET, writes are not'), () => {
    for (const { request, expected } of fixtures.classify) {
      const method = String(handler.confirmationMethod(fixtures.operation, request.method, request.body)).toUpperCase();
      if (expected === 'read') assert.ok(['GET', 'HEAD', 'OPTIONS'].includes(method), `${method} for a read`);
      else assert.ok(!['GET', 'HEAD', 'OPTIONS'].includes(method), `${method} for a ${expected}`);
    }
  });

  test(label('transport only: the handler sends through ctx.transport, once per request, and nothing else'), async () => {
    const transport = fakeTransport(() => fixtures.response);
    const request = handler.buildRequest(fixtures.operation, fixtures.inputs);
    const events = await collect(handler.execute(request, { transport }));
    assert.equal(transport.calls.length, 1);
    assert.deepEqual(transport.calls[0].request, request);
    assert.equal(events[0].type, 'open');
    assert.ok(events.some((e) => e.type === 'message' && e.response === fixtures.response));
    assert.equal(events[events.length - 1].type, 'close');
  });

  test(label('without a transport nothing is sent: one error event, no exception'), async () => {
    const events = await collect(handler.execute(handler.buildRequest(fixtures.operation, fixtures.inputs), {}));
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'error');
  });

  test(label('a failing transport becomes an error event that keeps the original error'), async () => {
    const boom = new Error('connection reset');
    const transport = fakeTransport(() => { throw boom; });
    const events = await collect(handler.execute(handler.buildRequest(fixtures.operation, fixtures.inputs), { transport }));
    const failure = events.find((e) => e.type === 'error');
    assert.ok(failure);
    assert.equal(failure.error, boom);
    assert.equal(events.some((e) => e.type === 'message'), false);
    assert.equal(handler.classifyResult(events).class, 'network-error');
  });

  test(label('cancellation: the signal reaches the transport and the run ends instead of hanging'), async () => {
    const controller = new AbortController();
    const transport = fakeTransport((_request, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
    }));
    const running = collect(handler.execute(handler.buildRequest(fixtures.operation, fixtures.inputs), { transport, signal: controller.signal }));
    setImmediate(() => controller.abort());
    const events = await running;
    assert.equal(transport.calls[0].options.signal, controller.signal);
    assert.equal(events[events.length - 1].type, 'error');
    assert.equal(events[events.length - 1].error.name, 'AbortError');
  });

  test(label('classifyResult: a normal response and an error each get a class and reasons'), () => {
    const ok = handler.classifyResult([{ type: 'open' }, { type: 'message', response: fixtures.response }, { type: 'close' }]);
    assert.equal(ok.class, fixtures.successClass);
    assert.ok(Array.isArray(ok.reasons));
    const failed = handler.classifyResult([{ type: 'error', kind: 'policy', message: 'blocked' }]);
    assert.equal(failed.class, 'policy-blocked');
    assert.deepEqual(failed.reasons, ['blocked']);
  });
}

/**
 * The same promises for a streaming handler. fixtures: { operation, connect (inputs), message (inputs, or null for receive-only),
 * messageClass, connectClass }. The fake transport's streams are controlled by the test, so nothing real is opened.
 */
function runStreamContractSuite({ test, assert, handler, fixtures }) {
  const label = (name) => `stream contract [${handler.id}]: ${name}`;
  const { AsyncQueue } = require('../streams/queue');
  const collect = async (iterable) => { const out = []; for await (const event of iterable) out.push(event); return out; };
  const fakeStream = () => {
    const queue = new AsyncQueue();
    return { queue, info: { protocol: handler.id }, events: queue, sent: [], stopped: false,
      async send(data) { this.sent.push(data); }, stop() { this.stopped = true; queue.push({ type: 'close', by: 'user', clean: true }); queue.end(); } };
  };
  const fakeTransport = (behaviour) => { const calls = []; return { calls, openStream: async (request, options) => { calls.push({ request, options }); return behaviour(request, options); } }; };

  test(label('has the whole shape'), () => {
    assert.equal(typeof handler.id, 'string');
    for (const name of ['describeOperation', 'buildRequest', 'classify', 'execute', 'classifyResult', 'confirmationMethod']) assert.equal(typeof handler[name], 'function', name);
  });

  test(label('buildRequest is pure and builds the connection and the message separately'), () => {
    const before = JSON.stringify(fixtures.connect);
    const a = handler.buildRequest(fixtures.operation, fixtures.connect);
    assert.deepEqual(a, handler.buildRequest(fixtures.operation, fixtures.connect));
    assert.equal(JSON.stringify(fixtures.connect), before);
    assert.equal(a.kind, 'connect');
    assert.equal(a.protocol, handler.id);
    if (fixtures.message) assert.equal(handler.buildRequest(fixtures.operation, fixtures.message).kind, 'message');
  });

  test(label('connecting is a read, and sending a message is a write'), () => {
    assert.equal(handler.classify(handler.buildRequest(fixtures.operation, fixtures.connect)), fixtures.connectClass || 'read');
    assert.equal(handler.confirmationMethod(fixtures.operation, 'GET', handler.buildRequest(fixtures.operation, fixtures.connect)), 'GET');
    if (fixtures.message) {
      const message = handler.buildRequest(fixtures.operation, fixtures.message);
      assert.equal(handler.classify(message), 'write');
      assert.equal(handler.confirmationMethod(fixtures.operation, 'POST', message), 'POST');
    }
  });

  test(label('transport only: the stream is opened once through ctx.transport, with the cancel signal'), async () => {
    const stream = fakeStream();
    const transport = fakeTransport(() => stream);
    const controller = new AbortController();
    const request = handler.buildRequest(fixtures.operation, fixtures.connect);
    const running = collect(handler.execute(request, { transport, signal: controller.signal }));
    setImmediate(() => { stream.queue.push({ type: 'message', data: 'hello', size: 5 }); stream.stop(); });
    const events = await running;
    assert.equal(transport.calls.length, 1);
    assert.deepEqual(transport.calls[0].request, request);
    assert.equal(transport.calls[0].options.signal, controller.signal);
    assert.equal(events[0].type, 'open');
    assert.equal(events[0].stream, stream);
    assert.ok(events.some((e) => e.type === 'message' && e.data === 'hello'));
    assert.equal(events[events.length - 1].type, 'close');
  });

  test(label('without a transport nothing opens: one error event'), async () => {
    const events = await collect(handler.execute(handler.buildRequest(fixtures.operation, fixtures.connect), {}));
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'error');
  });

  test(label('a transport that cannot open becomes an error event that keeps the original error'), async () => {
    const boom = Object.assign(new Error('refused'), { handshake: true });
    const events = await collect(handler.execute(handler.buildRequest(fixtures.operation, fixtures.connect), { transport: fakeTransport(() => { throw boom; }) }));
    assert.equal(events.length, 1);
    assert.equal(events[0].error, boom);
    assert.equal(handler.classifyResult(events).class, 'network-error');
  });

  test(label('a stream that fails part-way ends with an error event, not an exception'), async () => {
    const stream = fakeStream();
    const running = collect(handler.execute(handler.buildRequest(fixtures.operation, fixtures.connect), { transport: fakeTransport(() => stream) }));
    setImmediate(() => { stream.queue.push({ type: 'message', data: 'one', size: 3 }); stream.queue.fail(new Error('connection reset')); });
    const events = await running;
    assert.equal(events[events.length - 1].type, 'error');
    assert.match(events[events.length - 1].message, /connection reset/);
  });

  test(label('classifyResult: stopped by the user is success, maximum duration is partial, a broken close is failed'), () => {
    assert.equal(handler.classifyResult([{ type: 'open' }, { type: 'close', by: 'user', clean: true }]).class, 'success');
    const limited = handler.classifyResult([{ type: 'open' }, { type: 'close', by: 'limit', clean: true }]);
    assert.equal(limited.class, 'partial');
    assert.match(limited.reasons[0], /maximum duration/);
    assert.equal(handler.classifyResult([{ type: 'open' }, { type: 'close', by: 'server', clean: false, reason: 'dropped' }]).class, 'failed');
    assert.equal(handler.classifyResult([{ type: 'error', kind: 'policy', message: 'blocked' }]).class, 'policy-blocked');
  });
}

module.exports = { runContractSuite, runStreamContractSuite };
