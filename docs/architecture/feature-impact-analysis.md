# Feature Impact Analysis

## Existing architecture

The React renderer keeps UI state in `ui/src/App.tsx`; Electron IPC handlers, grouped by area in `lib/ipc/*.js` and registered from `main.js`, perform file persistence and network requests (window creation and the menu are in `lib/window.js`). Environments, library items, request history, preferences, and snapshots are JSON stores with owner-only writes.

## Impact

| Feature | Renderer | Main/IPC | Library | Persistence |
|---|---|---|---|---|
| Environment order | Settings cards, drag/focus states | validate and save ID order | ordering helpers | `environment-order.json` |
| HTTP support | warning and acknowledgement | exact selected-origin validation and pinned transport | network policy | none |
| Snapshot merge | comparison and review dialog | compare/merge handlers | snapshot merge module | atomic workspace snapshot replacement |
| Recent APIs | Library tab and sidebar section | sanitized recent projection | history store query | existing history file |
| Collapsed lists | independent sidebar state | none | preferences | preferences migration |

## Security boundaries

The renderer is not trusted for network authority. Every request is checked in the main process against a stable environment ID and exact normalized origin. DNS answers are classified and connection addresses are pinned for the request. Token endpoint requests are bound to an approved local token type. Snapshot merge never imports credentials, variables, token types, environments, or service overrides as a side effect.

## Backward compatibility

Missing environment order falls back to snapshot-then-local order. Missing sidebar preferences fall back to expanded. Existing history schema version 1 remains readable. Merged workspace snapshots preserve their existing stable workspace ID and metadata.

## Risks and mitigations

- API identity ambiguity: reject collisions and require explicit update selection.
- DNS rebinding/private targets: classify all resolved addresses and pin the selected address.
- Large merge comparison: run comparison in main and cap preview pages.
- Stale recent references: resolve each item by workspace and canonical identity on use.
- Failed writes: write temporary file, validate, rename, and retain the old file on failure.
