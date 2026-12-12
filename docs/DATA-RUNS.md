# Data runs, cookies, timeouts and retries

This page describes four request features added in step S60. They apply to every request you send.

## Run with data

Open a request, expand **Run with data**, paste a CSV (or a JSON list of objects) or choose a file, and press **Check data**.
The first five rows are previewed. **Run N rows** sends the request once per row, one after another.

- Column names must start with a letter and use only letters, digits and `_` (up to 40 characters). They become values you can place in the address, headers or body as `{{$capture.COLUMN}}`.
- Limits: 5 MB of data, 50 columns, 2,000 characters per value. The default cap is 1,000 rows; you can raise it to 5,000. If there is more data, the first rows are used and the preview says so.
- **Stop at the first row that fails** is on by default. A row fails when it gets an error status (400 or above), is blocked by a rule, or a script check fails.
- Only one data run happens at a time, and rows are never sent in parallel. **Cancel run** stops after the row in flight.
- Rows go through the same guarded send as a single request, so environment rules and confirmations apply to every row. Rows are not added to History; the results table is the record.
- The row values are kept in memory for the run and cleared afterwards.

## Cookies

Each environment has its own cookie jar.

- Cookies are kept in memory only and are gone when you quit the app.
- A cookie is sent back only to the exact address (scheme, host and port) that set it. A `Domain` attribute never widens that.
- `Secure` cookies are never sent over plain http, except to a local address, and are not accepted from plain-http servers (again except local ones).
- Limits: 50 cookies per environment, 20 per address, 4 KB per cookie.
- You cannot set a `Cookie` header yourself; the app adds the environment's cookies when it sends.
- **Settings > Environments > Cookies** lists names, places and flags. Values are never shown. **Clear cookies** empties that environment's jar.

## Timeout and retries

Under **Timeout and retries** in the request builder:

- Timeout: 1 to 120 seconds, 30 by default.
- Retries: 0 to 3, none by default. A request is tried again after a timeout, a reset connection, or a 408, 429, 502, 503 or 504. The wait grows each time (0.5 s, 1 s, 2 s, up to 5 s), and a `Retry-After` header is respected up to that limit.
- Only safe methods are retried (GET, HEAD, OPTIONS, PUT, DELETE). POST and PATCH are retried only if you tick the box that says this can repeat a change on the server.
- Every repeat is listed in the result ("Tried 3 times").
