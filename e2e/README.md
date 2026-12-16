# End-to-end tests

These tests start the real app (Electron) with a temporary profile and click through it with Playwright.
They talk only to small servers on `127.0.0.1` (see `test/fixtures/servers/`) and use fake data and fake tokens.

## Run

```
npm install
npm run e2e                # builds the renderer, then runs every spec
npx playwright test --config e2e/playwright.config.ts e2e/smoke.spec.ts   # one spec (build first)
```

On Linux without a display, prefix with `xvfb-run --auto-servernum --`.

## What is here

| File | What it checks |
|---|---|
| `smoke.spec.ts` | Launch, open a catalog, send one request to the REST fixture, see the response, open Settings, return Home. |
| `visual.spec.ts` | macOS-only screenshots of Home, Catalog, Builder and Settings, light and dark, at 1280×800 and 1920×1080. |
| `a11y.spec.ts` | Automatic accessibility check (axe) on the same four screens. Serious or critical findings fail. |
| `links.spec.ts` | Links in the page cannot navigate the app window or open windows (SEC-A04). |
| `graphql-scan-flow.spec.ts` | The real flow: Scan local project, a GraphQL-only Spring Boot service is listed and scanned, rules used are named, suggested rules are offered. |
| `scan-rules.spec.ts` | Settings › Scan rules remembers the chosen preset (also after a restart) and detects rules from a folder. |
| `about-updates.spec.ts` | Settings › About, updates with no feed, and the hosted-AI consent dialog. |
| `coverage.json` | Which spec covers which IPC area. `test/e2eCoverage.test.js` fails when a new area has none. |
| `helpers/` | `launchApp` (temporary profile, dialog stubs), `workspace` (fixture server + snapshot), `journey` (shared steps). |

## Screenshot baselines

Visual tests run only on macOS, with baselines in `e2e/baselines/darwin/`. They are skipped on Windows and Linux, so
visual regressions on those platforms are not checked.

- On macOS, after an intended design change: `npm run e2e:update` (the page size is fixed with a browser size override, so the images do not depend on the screen the test runs on), look at every changed image, commit them.
- A visual failure writes the expected, actual and diff images to `e2e/results/`. Open the diff before deciding.
- To see the guard work: change a colour in `ui/src/styles.css`, run `npm run e2e`, and the visual spec must fail. Revert after.

## Rules for writing tests

- Wait for what the screen shows (`expect(...).toBeVisible()`), never for a fixed time. The one fixed wait is in `launchApp` after a window resize.
- Each test starts its own app and profile, and removes them at the end. Tests never share state.
- The performance test measures input through the corresponding search-state update, not animation frames, which the OS may throttle when a window is covered. It searches across all 10,000 operations.
- Native dialogs are replaced by `launched.chooseFile(...)` / `chooseFolder(...)`; do not click real dialogs.
- No real network and no real credentials. Add a fixture server instead.
- Prefer roles and visible labels over CSS classes. A few classes (`.operation-row`, `.response-status`, `.response-body`) are used where the screen has no label; if you rename one, update the spec.

## First-run checklist (when the specs were written without being able to run them)

The specs were written from the source of `ui/src/App.tsx` without launching the app. On the first run, expect to adjust a few
selectors (menu names, the position of the access-token field in the request builder). Fix the selector, not the test idea.
