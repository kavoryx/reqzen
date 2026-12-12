# Windows (S52)

## Chrome
- macOS: hidden-inset title bar, traffic lights centred on the 56 px top bar (`lib/windowOptions.js`).
- Windows: hidden title bar with the system overlay (min / max / close, snap layouts keep working), Mica backdrop, overlay colours follow light and dark.
- Linux: the normal system frame.

## Remembered window state
`lib/windowState.js` saves size, position and maximised state to `window-state.json` in the user-data folder, half a second after the last move or resize, and again on close. On start the saved position is kept only if at least 120 px of the window is on a display that exists now; otherwise the position is dropped (the system centres the window) and the size is shrunk to fit the primary display. A missing or damaged file is the same as no file. A maximised or full-screen window keeps its last normal size.

Sidebar width is not saved because the sidebar has a fixed width today; there is nothing to remember until it becomes resizable.

## Every window is locked down the same way
`lib/windowSecurity.js` is the one definition of the web preferences (context isolation on, Node off, sandbox on, the one preload). The main window and the Settings window both use it, and a test fails if either sets its own security options. The navigation and window-open guards attach to every web contents (`lib/externalLinks.js`), so a second window gets them without any extra code; a test applies them to the Settings page address.

## Settings in its own window (macOS, flag `settingswindow`, off by default)
`lib/settingsWindow.js` opens the same page with `?window=settings&section=...`. The page starts on Settings without the sidebar. One window at a time; asking again brings it forward and moves it to the section.

Known gap before this flag can be turned on by default: environments, variables and confirmations are re-read in the main window whenever it regains focus (`workspace:changed`), so a request is never sent against a stale environment. Appearance and other preferences changed in the Settings window apply in the main window after the next start, because preferences are read once. That has to be closed before the default flips.
