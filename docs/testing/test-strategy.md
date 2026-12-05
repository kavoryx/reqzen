# Test Strategy

## Security regression tests

- Refuse a URL for enabled environment B when environment A is selected.
- Refuse stale environment/origin acknowledgements.
- Refuse arbitrary or imported token endpoints.
- Reject ambiguous, private, link-local, unspecified, multicast, metadata, and mixed DNS answers unless the exact configured origin policy permits them.
- Verify redirects remain disabled and TLS verification remains enabled.

## Environment tests

HTTP, HTTPS, localhost, IPv4, IPv6, private networks, invalid URLs, missing variables, empty order, unknown IDs, duplicates, restart persistence, and active-environment preservation.

## Snapshot merge tests

Identical, missing, changed, method/path conflicts, trailing slashes, parameter renaming, query differences, duplicate paths, different services/contracts, different folders, empty snapshots, large snapshots, selected updates, and persistence failure.

## Recent API tests

Empty history, repeated execution, bounded history, multiple snapshots, deleted APIs, replaced operations, restart, unavailable origins, clear/remove actions, collapse persistence, and no automatic execution.

## Cross-platform and UI tests

Keyboard focus, drag affordances and equivalents, sidebar resizing/scrolling, Command versus Control shortcuts, light/dark themes, narrow windows, macOS traffic lights, and Windows title controls.

## Quality commands

```text
npm test
npm run typecheck
npm run build
npm audit --omit=dev
```
