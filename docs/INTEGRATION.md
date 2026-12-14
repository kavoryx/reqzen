# Notifications and system integration (S54)

## Notifications
A system notification appears when a **scan**, an approved **chat plan or saved flow**, or a **request that took 8 seconds or more** finishes, and only when **no Reqzen window has focus**. Clicking it brings Reqzen forward. It can be switched off in Settings › Appearance › "Notify me when work finishes" (on by default).

The text is fixed: "Scan finished", "Flow did not finish" and so on, with "Open Reqzen to see the result." It never contains a name, path, address, token or response. A test checks every wording for that.

## Progress
Scans, plans, flows and requests show progress on the Dock or taskbar icon while they run. Unknown length shows an indeterminate bar; several tasks at once share one bar that goes away when the last one ends.

## Recent folders and opening a folder
A folder that scanned successfully is added to the system's recent list (Dock menu on macOS, jump list on Windows).

A folder handed to Reqzen by the system (macOS "Open With", or `Reqzen.exe C:\path\to\project` / the jump list on Windows) goes to Home and Reqzen asks "Scan this folder?" first, with Cancel as the default. Opening a folder from outside is a request, not permission to read it. A second launch passes its folder to the copy already running (one copy per profile). On macOS the app declares itself an alternate handler for folders in its Info.plist, so it appears under "Open With". Windows has no folder association in the installer; use the command line or the jump list.

## Manual checklist (macOS and Windows)
1. Start a scan of a large folder, then switch to another app. A "Scan finished" notification appears; clicking it brings Reqzen forward.
2. While the scan runs, the Dock icon (macOS) or taskbar button (Windows) shows progress, and it clears at the end.
3. With Reqzen in front, finish a scan: no notification.
4. Turn the setting off, repeat step 1: no notification.
5. After a scan, the folder appears in the Dock menu "Recent" or the jump list.
6. macOS: right-click a folder › Open With › Reqzen. Windows: run Reqzen with a folder path. Both show "Scan this folder?" and nothing is scanned until you confirm.
