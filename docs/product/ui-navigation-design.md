# UI and Navigation Design

## Hierarchy

Home, Catalog, Sources, Favourites, Recent APIs, Library, and Settings retain their existing purposes. Recent APIs is placed below Favourites to avoid duplicating primary navigation. Library provides a full Recent APIs view; the sidebar shows at most five resolved items plus View All.

```text
Workspace
  Home
  Catalog
  Library
Sources
  [snapshot list]
Favorite APIs
  [up to 5 items]
Recent APIs
  [up to 5 items]
Settings
Keyboard shortcuts
```

## Snapshot merge layout

The merge interface uses a three-step dialog: source/destination selection, comparison and strategy, then final preview. Rows show method, normalized path, service, status, and a deterministic action. Changed APIs require an explicit Update choice.

## Environment ordering layout

Each environment card begins with a drag handle and position controls. During drag, only the destination boundary is highlighted. The active environment and request panel are unaffected.

## Space management

Favourites and Recent APIs collapse independently. Each list has a bounded preview and internal scrolling. Essential navigation remains fixed. Sidebar collapse, resize, and left/right placement remain available.

## Empty, loading, and error states

- Recent: "Execute an API to see it here."
- Merge comparison: progress status and cancellation feedback.
- Unavailable recent item: "API no longer exists in this snapshot."
- Failed order/merge persistence: no optimistic success; previous state remains visible with a retry message.
