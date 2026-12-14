# Command line (`reqzen`)

The CLI runs scans, flows and drift checks without the desktop app. It uses the same libraries as the app (scanner, planner, guardian,
executor and the one send core in `lib/runCore.js`), so a flow behaves the same in a terminal, in CI and on the desktop.

```
reqzen scan <path...> [--rules spring|nestjs|fastapi|express|flask|django] [--graphql-rules preset] [--service name] [--out snapshot.json]
reqzen run <flow.json|collection.json> --catalog snapshot.json --env <name> [--flow name] [--var name=value] [--data rows.csv]
           [--env-file envs.json] [--allow-write] [--allow-env name,...] [--no-auth]
reqzen drift <baseline.json> <current.json> [--fail-on breaking|any|none]
reqzen mcp
```

Common options: `--format human|json|junit` (default human) and `--out file` (the report goes to the file; for `scan`, the snapshot does).

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Everything passed. |
| 1 | A test failed: a step answered with something other than 2xx, a data row failed, or a scan found no APIs. |
| 2 | Drift that fails the check (see `--fail-on`). |
| 3 | Configuration problem: a bad option, a missing or invalid file, an unknown environment, a missing parameter. |
| 4 | Blocked by policy. Nothing was sent. |

## Flows, collections and data

- **Flow file:** a flow as the app saves it (`name`, `parameters`, `steps` with `operationId` and `inputs` of kind `literal`, `parameter` or `binding`). A file that holds several flows (`{ "flows": [...] }`, like the app's `chat-flows.json`) needs `--flow <name>`.
- **Collection file:** `{ "collection": "name", "requests": [{ "operationId": "...", "inputs": { "name": "value" } }] }` runs the requests in order. Up to 12 steps.
- **Step body:** an operation whose request body the scanner could not describe field by field can carry its own body: `"body": { "name": "{{itemName}}" }`. `{{name}}` is replaced by a flow parameter, escaped for JSON, so a value cannot add fields or break the JSON.
- **`--var name=value`** sets a parameter. **`--data rows.csv`** runs the flow once per row (a header of parameter names, then rows; at most 500 rows and 50 columns).
- **Catalog:** the snapshot from `reqzen scan --out`, or one exported from the app. Only REST operations run for now.
- **Environments:** those in the snapshot, plus any in `--env-file`: `[{ "name": "Staging", "baseUrl": "https://staging.example.com", "production": false, "trustPlainHttp": false }]`. Pick one with `--env`.

## Safety rules

- **Secrets:** the access token comes only from `REQZEN_TOKEN`, or `REQZEN_TOKEN_<ENVIRONMENT>` (for example `REQZEN_TOKEN_STAGING`), which wins. There is no option for a token, so it cannot end up in a shell history or a process list. `--no-auth` sends no token.
- **Redaction:** every report and message is redacted. The token is removed by value, and bearer tokens, key and secret values, JWTs and long random strings are removed by pattern. Reports hold no request headers and no response bodies.
- **Writes:** a flow that changes data (POST, PUT, PATCH, DELETE, and similar) needs both `--allow-write` and an environment on the `--allow-env` list. Without both, the run exits 4 and sends nothing.
- **Production:** an environment marked `production` is blocked unless it is on the `--allow-env` list, for reads as well as writes.
- **Credentials over plain HTTP:** sending a token to an `http://` address needs `"trustPlainHttp": true` on that environment in the env file, the same choice the app asks for.
- **The same guardian as the app:** step limits, administration-style operations, an incomplete API contract and missing inputs are checked exactly as in the chat agent. A policy block is never retried for the next data row.

## Reports

- **human:** short lines per step: `PASS`, `FAIL`, `BLOCKED` or `SKIP`, the status and the time.
- **json:** the full report with sorted keys (`command`, `flow`, `environment`, `iterations`, `summary`; for drift `added`, `changed`, `removed`, `graphql`).
- **junit:** one test suite per run, a test case per step. A failed step is a `<failure>`, a policy block is an `<error>`, steps after a problem are `<skipped>`. Drift is a suite with a case per breaking finding.

## Drift

`reqzen drift` compares two snapshots with the app's own compare. A removed operation is breaking. For GraphQL services that carry a schema it also runs the schema drift check. `--fail-on breaking` (the default) exits 2 for removed operations and breaking GraphQL changes, `any` also for added or changed operations, `none` never.

## Example

```
reqzen scan ./services/shop --service shop --out baseline.json
reqzen run smoke.flow.json --catalog baseline.json --env Staging --env-file envs.json --format junit --out report.xml
reqzen drift baseline.json current.json --fail-on breaking
```

`reqzen mcp` is the same bridge as `scripts/reqzen-mcp.js` (see `docs/MCP.md`): it forwards an assistant's stdio messages to the running app using `REQZEN_MCP_URL` and `REQZEN_MCP_SECRET`.
