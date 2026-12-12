# GraphQL subscriptions (S64)

Behind the `protocols` flag (on in development builds, off in release builds). Two ways in: open **Streams** in the top bar and choose **GraphQL subscription**, or open a subscription in the GraphQL request builder and press **Subscribe in Streams**, which opens the dialog with the document and variables filled in. Nothing is sent until you press **Connect**.

## What you can do

- Choose the **transport**:
  - **WebSocket** speaks the `graphql-transport-ws` protocol: it connects, sends `connection_init` (with your connection parameters, if any), waits for `connection_ack`, sends one `subscribe`, then shows each `next` result. It answers `ping` with `pong`.
  - **Event stream** speaks the `graphql-sse` "distinct connections" form: one request with the document in the address, and each `next` event is shown.
- Enter the **subscription**, **variables** (a JSON object), an **operation name** if the document has several, and, for WebSocket, **connection parameters** (one `name: value` per line, often a token).
- Watch results arrive in the event list. The last line says how it ended: `The subscription completed.`, `Stopped by you.`, or the server's errors.
- **Stop** sends `complete` to the server and closes the connection. **Export** works as for other streams.

## Safety rules

- **Only a subscription can be started here.** The document is read, not trusted by its label: if any part of it is a query, a mutation, or cannot be read, it is refused before any connection is made. A mutation can never be sent as a stream.
- A subscription only **receives**. The only things written to the server are the one subscribe message and `complete` when you press Stop.
- It stays inside the chosen environment, with the same address, DNS, proxy and certificate rules as every other request. A subscription is a read, so a protected environment does not ask for its name.
- **Connection parameters count as a credential.** Over plain `http`/`ws` the dialog asks first, and the values are masked if a server echoes them back. They are sent only in `connection_init`, never in the address.
- The same duration and size limits as other streams apply (10 minutes by default, 1 hour at most; 10,000 events kept).

## Under the hood

`lib/streams/subscription.js` opens the two forms on top of the existing WebSocket and event-stream clients (`openWebSocket` gained an optional subprotocol, which the server must accept). `lib/protocols/graphql-subscriptions.js` is the protocol handler; it reuses the GraphQL document reader from `lib/graphql/invoke.js` to decide read or write. The builder hands over its document through a small bridge in `ui/src/screens/RequestBuilder/stream/handoff.ts`. No runtime dependencies were added.

## Not in this step

Reconnecting a dropped subscription, several subscriptions on one connection, and the older `subscriptions-transport-ws` protocol. A server that does not agree to `graphql-transport-ws` is refused with an explanation.
