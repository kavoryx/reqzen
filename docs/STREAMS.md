# Streams: WebSocket and Server-Sent Events (S62)

Behind the `protocols` flag (on in development builds, off in release builds). Press **Streams** in the top bar.

## What you can do

- **WebSocket:** connect, read every message, send text or binary (base64) messages, Stop.
- **Server-Sent Events:** connect and read named events with their ids. Reconnecting after a lost connection is **off by default**; when on, it resumes with `Last-Event-ID`, waits at least one second between tries, and gives up after five.
- **Export** the kept events as JSON lines or as a readable log.

## Safety rules

- Every stream belongs to one environment and must stay inside that environment's address. The same checks as an ordinary request apply: the address is resolved once and pinned, blocked addresses are refused, and the environment's proxy and certificate settings are used.
- Sending credentials (an Authorization header, your access token) over plain `http` or `ws` asks first.
- Connecting is a read. **Every message you send is a write**, so a protected environment asks for its name before a message goes out.
- A stream always has **Stop** and a **maximum duration** (10 minutes by default, 1 hour at most).
- The newest **10,000** events are kept; older ones are dropped and counted. A message larger than 1 MB stops the stream with an explanation. Long messages are kept as a preview with their real size.
- Anything a server echoes that matches a known secret is masked before it reaches the screen.

## Under the hood

`lib/streams/` holds the socket (`connect.js`), the two clients (`websocket.js`, `sse.js`), the ring buffer, the limits and the session manager. `lib/protocols/websocket.js` and `sse.js` are the handlers; they open streams only through `ctx.transport.openStream`. The page polls `stream:poll` for new events, so nothing is pushed into the window.

The two handlers pass the shared stream contract suite (`runStreamContractSuite`) and the no-network lint, like REST and GraphQL do.

## Not in this step

Cookies are not added to streams. SSE `retry:` below one second is raised to one second. gRPC is described in `docs/GRPC.md`; GraphQL subscriptions are described in `docs/SUBSCRIPTIONS.md`.
