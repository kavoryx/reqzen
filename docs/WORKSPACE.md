# Workspace folders

Reqzen can keep your workspace as a folder of plain, readable files, so it can live in git next to your code and be reviewed like code.

## What is saved

```
workspace.json                     name, id, defaults (shared variables, collections, hidden APIs, custom fields)
environments/<name>.json           one file per environment you made
requests/<folder>/<name>.request.json   saved requests, grouped by folder
flows/<name>.flow.json             saved chat flows
overrides/<name>-<hash>.json       your edits to scanned APIs (summary, description, custom fields)
.reqzen-ignore                     files the app must leave alone (one pattern per line)
```

Files are written the same way every time (sorted keys, two-space indent, trailing newline), so a save with no changes writes nothing and a small change is a small diff. Items keep their id when renamed.

## What is never saved

Secrets. Before anything is written the whole bundle is scanned. Values of variables or fields with sensitive names, credentials inside addresses and strings that look like tokens or keys are left out, and the panel names what was left out (never the value). Turn on "Refuse to save if anything looks like a secret" to stop instead of leaving values out.

## Safety rules

- Only files Reqzen wrote are ever changed or removed. Your own files in the folder are left alone.
- Links (symlinks) are never followed. Files over 2 MB are skipped, and a folder is limited to 5,000 files.
- A folder saved by a newer Reqzen is refused rather than half-read.
- Importing never deletes. "Add what is new" keeps what you have; "Update" replaces items that exist on both sides.

## Rescans and your edits to scanned APIs

Your edits to a scanned API are stored as overrides that remember the value they were made against. On a rescan: if the code still has the old value your edit is kept; if the code now matches your edit the override is dropped; if the code changed to something else your edit is kept and the change is listed. An API that has vanished but has your edits is kept and marked "NOT IN LATEST SCAN". Settings › Data › Last rescan says what happened.
