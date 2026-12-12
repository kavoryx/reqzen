# Agent access (MCP)

Reqzen can act as a tool server for an outside assistant. The assistant can search and describe your APIs. It cannot send anything:
every request it asks for waits in the **Agents** screen until you approve the exact request. The feature is off by default (flag `mcp`).

## How it works

1. In **Agents › Profiles**, make a profile. It says which services the assistant may see (read only unless you choose read and write),
   which environments it may use (non-production unless you list one), how many actions a session may queue, how many calls a minute,
   and when it ends (8 hours unless you change it).
2. Press **Start session**. Reqzen opens a listener on `127.0.0.1` only, makes a random secret for this session and shows the
   configuration to paste into the assistant. The secret works until you end the session or quit Reqzen. It is never stored.
3. The assistant calls these tools:

   | Tool | What it does |
   |---|---|
   | `search_catalog` | Searches the APIs the profile may see. |
   | `describe_operation` | Parameters, return shape, and whether the API changes data. |
   | `plan_request` | Checks inputs and shows the exact request, masked, without sending. |
   | `invoke` | Queues an action for approval. **Never sends.** |
   | `list_environments` | The environments the profile may use. |
   | `check_action` | What became of an action this session queued. |

4. Each queued action appears under **Agents › Approvals** with the exact request (token masked), the environment, the risk and a digest.
   **Approve and run** sends it through the same guarded send path as a manual request. In a production environment you also type the
   environment name. Actions expire after 10 minutes. Reject removes it.

## Safety rules

- Local only: the listener refuses any non-loopback client, any request with an `Origin` header (browsers), and any `Host` other than loopback.
- Every client must present the session secret. Unknown secrets are refused and logged.
- Default profile: read-only, non-production, short life, small budgets. A profile cannot reach a service it has no scope for.
- Writes, destructive calls and production always need your approval. The approval needs the digest shown on the card, so a changed card cannot be approved.
- Tool answers are redacted (tokens, credentials) and capped at 12,000 characters. Text in responses or API descriptions is data: it can never queue, approve or send anything.
- Everything is written to an append-only audit log. Each entry holds the hash of the one before it, so an edited or removed entry is found.
  **Agents › Audit log** shows whether the chain is intact and exports the log.

## The configuration

The snippet looks like this (the secret is different every session):

```json
{ "mcpServers": { "reqzen": { "command": "node", "args": ["/path/to/reqzen/scripts/reqzen-mcp.js"], "env": { "REQZEN_MCP_URL": "http://127.0.0.1:PORT/mcp", "REQZEN_MCP_SECRET": "…" } } } }
```

The bridge script forwards the assistant's stdio messages to the running app over loopback. Keep the snippet out of shared files and repositories.

## Turning it on

Release builds have the flag off. In a development build, start with `REQZEN_FLAGS=mcp=on`.
