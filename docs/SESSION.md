# Open requests, drafts and crash recovery

Reqzen keeps the requests you have open as tabs. Each tab remembers the environment, the parameter values, the headers and body you typed and whether to use the access token. Edits are saved to a small file in Reqzen's data folder about a second and a half after you stop typing, so a crash, a power cut or a forced quit loses nothing.

## What you see

- With two or more requests open, a tab bar appears at the top of the request builder. Arrow keys, Home and End move between tabs. A dot on a tab means it has edits you have not sent yet.
- Closing a tab with unsent edits asks first. Closing a tab never changes a saved request.
- Closing the request builder keeps your tabs. Opening a request that already has a tab brings it back exactly as you left it.
- At most 12 tabs are kept. When the limit is reached the oldest tab without unsent edits is replaced; if every tab has edits you are asked to close one.
- After a restart, a bar on the home screen says how many requests were restored and how many had unsent edits. Choose Reopen to continue.

## What is never kept

Drafts are separate from saved requests and from request history. Access tokens are not part of a draft. Before anything is written, values with sensitive names, header lines that carry credentials and strings that look like keys or tokens are left out, using the same detection as workspace folders and the AI redaction. A draft larger than 200 KB is not kept (the tab stays), and the whole file is limited to 1 MB.

## Turning it off

Settings › Privacy and data › "Restore my open requests when Reqzen starts". When it is off, nothing is saved, and the next start forgets any session that was kept before.

## Files and limits

`session.json` in the data folder holds the tabs. A damaged file, or one written by a newer version, is ignored and Reqzen starts with no tabs.
