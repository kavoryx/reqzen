# Performance baseline

Measured with `npm run bench` on a synthetic workspace of 10,000 operations
(`bench/generate.js`, fixed seed, so every run sees the same data). The CI step
`npm run bench:check` fails when a median is more than 3x the recorded baseline
(and more than 5 ms slower). Budgets come from design doc 14, section 5.

| Case | What it measures | Budget |
| --- | --- | --- |
| search-index-build | Building the searchable records once per catalog | 500 ms |
| search-per-keystroke | One search as a letter is typed, 10,000 operations | 100 ms |
| search-first-keystroke-cold | The first search after a catalog loads, before idle-time warm-up | 300 ms |
| snapshot-parse | Parsing a 10,000-operation snapshot | 1000 ms |
| history-add-and-page | Adding a history entry, paging, querying | 300 ms |
| scan-400-files | Scanning 400 source files | 20000 ms |

First recorded numbers (sandbox, linux-arm64, Node 22, 4 CPUs): index build
3.2 ms, search per keystroke median 69 ms (p95 93 ms), snapshot parse 13 ms,
history add 38 ms median, scan 178 ms.

After the first optimisation (S69b): the app now tokenises every operation once, in
small slices after a catalog loads, and remembers the parsed query and search
options. Search per keystroke fell from a 69 ms median to about 17 ms (worst
about 43 ms); the first search after load, if typed before the warm-up finishes,
takes about 82 ms. Results are identical; the existing search tests pass
unchanged.

Findings
- Unpinned history is capped at 2,000 entries by design, so the "50,000
  entries" figure in the plan cannot be reached; pinned entries are not capped.
- Every history add rewrites the whole file. It runs outside the window and is
  well inside its budget, so it is left as is.

Lists
- The catalog is paged (10 rows by default) and history is read in pages of at most
  500, so the window never draws thousands of rows. A virtualised list is not
  needed and was not added.

Large responses (S69)
- A body up to 2 MB is returned whole, as before. A larger body is streamed to an
  owner-only temporary file; the window shows the first and last megabyte, with
  Save to file and Open externally. Past 256 MB the request is stopped.
- Only the newest five response files are kept, and they are removed when the app
  quits. The saved file is the exact server response (the token scrub applies to
  the preview only).

Measured in the real app by `e2e/perf.spec.ts` (prints a JSON line with cold start,
catalog open, keystroke times and renderer memory). Not measured here (need the app running on a Mac): cold start, scrolling a
10,000-row list, and a very large response. Run those on your machine and add
the numbers below.

To refresh the baseline after a deliberate change: `npm run bench:write`.

Historical measurements in the real app (macOS arm64, Electron, 10,000 operations, `e2e/perf.spec.ts`).
These predate the change to measure search-state updates across all services rather than animation frames in the initially selected service.
- Cold start to the Home screen: 1,042 ms (budget 3,000 ms)
- Opening the 10,000-operation snapshot to the first catalog row: 233 ms
- Typing "order" in the catalog search, per keystroke including rendering: 64, 33, 38, 45 and 35 ms
- Renderer memory after opening: about 20 MB
