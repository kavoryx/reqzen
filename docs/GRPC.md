# gRPC (S63)

Behind the `protocols` flag (on in development builds, off in release builds). Press **Streams** in the top bar and choose **gRPC**.

## What you can do

1. **Get the schema.** Paste a `.proto` file and press *Load pasted text*, press *Import .proto files* (imports are found next to the chosen files by file name), or press *Discover with server reflection* to ask the server itself. Reflection is tried as `v1` first, then `v1alpha`, and counts as a read.
2. **Choose a method.** The page lists each service and method with its kind: one request and one response, one request and many responses, many requests and one response, or many in both directions. A starting JSON message is filled in from the schema.
3. **Connect.** The request message is checked as JSON before anything is sent. Responses appear as they arrive, with the response headers and a final line such as `Finished with OK` or `Finished with NOT_FOUND: no such item`.
4. **Keep talking** on client-streaming and bidirectional calls: send more messages, then press **Finish sending**. **Stop** cancels the call at any time.
5. **Export** the kept events as JSON lines or as a readable log.

JSON follows the protobuf JSON mapping: 64-bit numbers are strings, bytes are base64, enums are names, and both `snake_case` and `lowerCamelCase` field names are accepted.

## Safety rules

- A call belongs to one environment and must stay inside that environment's address. The address is resolved once and pinned, blocked addresses are refused, and the environment's proxy and certificate settings apply, exactly as for an ordinary request.
- A **read** call does not ask. A **write** call to a protected environment asks you to type the environment name first. Reflection is a read.
- **The class is an assumption.** gRPC does not say whether a method changes data, so a name that starts with `Get` or `List` is treated as a read and every other name as a write. The page says so and lets you change it. When unsure, leave it as a write.
- Your access token, if you choose to send it, goes only as `authorization` metadata, and asks first over plain `http`. Metadata names that gRPC reserves (such as `grpc-timeout`) cannot be set.
- Every call has a **deadline** (30 seconds by default, one hour at most) and the same message and buffer limits as other streams.
- A failed call shows the gRPC status name and message; a server that does not speak gRPC or HTTP/2 is explained in plain words.

## Under the hood

`lib/grpc/` holds the `.proto` reader, the protobuf JSON codec, message framing, status and metadata rules, file descriptors, reflection, starting-message templates and the catalog the page lists. `lib/streams/grpc.js` runs the call over HTTP/2 on the policy-bound socket, and `lib/protocols/grpc.js` is the protocol handler. No runtime dependencies were added.

## Not in this step

Server-side TLS client certificates beyond what the environment already sets, `.proto` features outside the common proto2/proto3 subset (custom options are read and ignored), and gRPC-Web. GraphQL subscriptions are S64.
