# Reqzen UX Enhancement Proposal

## Goal

Evolve Reqzen into a focused developer desktop application without replacing established workflows. The common visual language remains shared across platforms, while Electron supplies platform-appropriate window chrome and shortcuts.

## Features

### Environment ordering

Current environment order is snapshot order followed by local-environment insertion order. The Settings list will become reorderable with a visible handle, insertion marker, hover state, and move-up/down controls for keyboard and screen-reader users. Reordering persists independently of environment data and does not change the active environment.

```mermaid
flowchart LR
  A[Drag environment] --> B[Show insertion marker]
  B --> C[Validate stable ID permutation]
  C --> D[Atomically save order]
  D --> E[Refresh list without changing selection]
```

### HTTP environments

HTTP and HTTPS remain valid environment protocols. Requests are bound to the selected environment's exact origin, not a union of configured hosts. Private and HTTP destinations require an explicit request acknowledgement when credentials or sensitive content are present. HTTPS certificate validation and redirects remain unchanged.

### Snapshot merge

Snapshot merge is a review-first operation:

1. Choose source and destination.
2. Compare canonical API identities.
3. Choose Merge All, Differences Only, or Select APIs.
4. Review New, Existing, Changed, Selected, and Skipped groups.
5. Confirm additions and explicit replacements.
6. Validate and atomically persist the destination.

The source is immutable. Unrelated destination APIs, service definitions, metadata, and workspace identity remain intact.

### Global Recent APIs

Request history remains the execution record. Recent APIs is a bounded projection of the latest sanitized run per workspace/API identity. It appears as a Library tab and a compact collapsible sidebar section. Opening an item resolves against the current validated catalog; it never restores credentials or executes a request automatically.

## Accessibility and platform behavior

- All actions have visible keyboard focus and accessible names.
- Drag-and-drop has keyboard equivalents.
- macOS uses native traffic lights, Command shortcuts, and standard focus behavior.
- Windows uses Fluent-style title-bar overlay, Control shortcuts, and Mica-compatible surfaces.
- Loading, empty, unavailable, persistence-error, and confirmation states are explicit.

## Acceptance criteria

Environment ordering survives restart, HTTP destinations work only when explicitly configured, all merge strategies preserve data and prevent ambiguity, and Recent APIs opens valid current APIs without breaking per-API history.
