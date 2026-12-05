# Data Model Changes

## Environment order

`environment-order.json` contains:

```json
{
  "schemaVersion": 1,
  "ids": ["environment-id-1", "environment-id-2"]
}
```

The list must contain each known ID at most once. Unknown/missing IDs are reconciled at load; a save rejects unknown and duplicate IDs.

## Preferences

```json
{
  "sidebar": {
    "favouritesCollapsed": false,
    "recentCollapsed": false
  }
}
```

Defaults are applied to older preference files.

## Snapshot identity

Workspace records retain a stable `id`, name, timestamps, canonical `text`, and optional custom metadata. Merges update content while preserving the destination ID. A canonical API identity is represented as structured fields rather than concatenated unescaped strings:

- service name/service ID
- HTTP method
- normalized path template
- contract version

`operationId` remains an imported/display identifier and is never assumed globally unique.

## Recent API projection

```json
{
  "workspaceId": "snapshot-id",
  "operationId": "display-id",
  "method": "GET",
  "path": "/items/{itemId}",
  "summary": "Get item",
  "createdAt": "ISO-8601",
  "status": 200,
  "outcome": "success",
  "historyId": "run-id"
}
```

No request headers, bodies, tokens, or full definitions are included.

## Migration

All additions are additive with schema defaults. Existing arrays and JSON files remain valid. No snapshot format version increment is required for a merge because it produces an already-supported snapshot.
