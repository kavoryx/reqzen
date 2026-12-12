# Request scripts

Scripts are off unless the **Request scripting** flag is on (it is off in release builds). When it is on, a request has a Scripts panel in the request builder.

## What a script can do

A request has up to two scripts: one before sending and one after the response. They are plain JavaScript and can use `await`.

| Name | Before sending | After the response |
| --- | --- | --- |
| `request` | Read and change `url`, `headers` and (for text bodies) `body` | Read only |
| `response` | not available | `status`, `headers`, `body` (text) |
| `variables.get(name)` / `variables.set(name, value)` | yes | yes. A value you set is used later as `{{$capture.name}}` in the same environment |
| `assert(condition, message)` | yes | yes. A failed check is shown next to the response and does not stop the request |
| `skip()` | Stops this request before it is sent | no effect |
| `send({ method, url, headers, body })` | yes | yes. Returns `{ ok, status, headers, body, problems }` |
| `console.log(...)` | yes | yes. Shown in the Scripts panel |

## What a script cannot do

- Read or write files, use the network on its own, run programs, or read environment variables.
- Use `process`, `require`, `fetch`, `import()`, timers, `eval` or `Function(...)`.
- Send a request to another host. `send()` goes through the same checks as a request you send yourself: the environment's address, the production rules, confirmations. It cannot confirm a production change for you, and a script that `send()` makes does not run scripts of its own.
- See access tokens or secret captured values. Only non-secret captured values are given to a script.

## Limits (per script run)

1 second of script time, 32 MB of memory, 8 seconds in all (including waiting for `send()`), 5 `send()` calls, a 20,000 character script, 50 log lines, 100 checks. A script that goes over is stopped and the reason is shown.

## Turning scripts on

- Saving a script does not turn it on. You switch it on with **Run these scripts**.
- The first time in a workspace, and for any script that came from an import, a dialog shows the code and asks you to confirm.
- Scripts that arrive from an import are always off.

## How it is isolated, and what that does not cover

Each run happens in its own worker thread, in a fresh JavaScript context with an empty global (no Node or Electron objects, no timers, no code generation from strings, no dynamic import). Only plain text crosses in and out; no object from the app is ever handed to the script, which is what stops the usual escape through `this.constructor.constructor("return process")()`. The worker has a memory cap and is stopped if it runs too long. The tests in `test/script/` try fourteen escape routes and every limit.

This is defence in depth, not a guarantee. A JavaScript engine bug could in principle let hostile code out of any in-process sandbox. That is why scripting is off by default, why imported scripts are off, and why you are asked to read a script before it runs. Do not turn on scripts you have not read.
