# Protocol handlers (S61)

Every way of talking to a service is one **protocol handler** with the same shape. REST and GraphQL are the first two; WebSocket, SSE and gRPC (S62 onward) are added the same way. The send pipeline (policy, confirmations, retries, history, masking) is shared. Only the protocol-specific parts live in a handler.

| Member | What it does |
| --- | --- |
| `id` | `"rest"`, `"graphql"`, and later others |
| `describeOperation(operation, body)` | Extra fields shown in History (GraphQL adds the operation type and field) |
| `buildRequest(operation, inputs)` | Pure. Turns the inputs into `{ method, url, headers, body }`. No I/O and no change to its input |
| `classify(request)` | `read`, `write`, `destructive` or `stream`. Feeds the confirmation prompts |
| `confirmationMethod(operation, method, body)` | The method the saved confirmation settings are looked up with. Keeps the app's earlier rule exactly |
| `execute(request, ctx)` | Async iterable of events: `open`, `message`, `close`, `error`. It sends only through `ctx.transport` |
| `classifyResult(events)` | `success`, `partial`, `failed`, `policy-blocked` or `network-error`, with reasons |

## Rules

- A handler never opens a connection. `ctx.transport` is the only way out, and it carries destination checks, size and time caps, and proxy and TLS settings.
- A failure is an `error` event that keeps the original error, so the pipeline can rethrow exactly what the transport threw (retries depend on it).
- A test (`test/protocols/contract.test.js`) fails if any file in `lib/protocols/` imports `net`, `http`, `https`, `http2`, `tls`, `dgram`, `dns`, `ws`, `child_process` and similar modules, or calls `fetch` or `new WebSocket`.

## Adding a handler

1. Create `lib/protocols/<id>.js` with the members above and register it in `index.js`.
2. Add one `runContractSuite({ test, assert, handler, fixtures })` call in `test/protocols/`. The suite checks the shape, that `buildRequest` is pure, classification, that sending goes through `ctx.transport` exactly once, that a failing transport becomes an `error` event, that cancellation reaches the transport and ends the run, and result classes.
3. Streams (S62): emit `message` events with a ring buffer, give every stream a stop control and a maximum duration, and classify sending a message as a write.

## What changed in S61

Nothing visible. The pipeline in `lib/ipc/requests.js` asks `handlerFor(operation)` for the history fields, the confirmation method, the result class and the send itself. The earlier tests, including the characterisation snapshots, pass unchanged.
