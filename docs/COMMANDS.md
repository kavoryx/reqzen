# Commands and menus (step S50)

Every command that has a menu item, a shortcut or a place in the command palette is listed once in `lib/commands/registry.js`.

## One registry, four readers

| Reader | What it takes from the registry |
| --- | --- |
| Application menu (`lib/window.js`) | The menu layout for the platform, each label, accelerator and enabled state |
| Command palette | Command rows (found by typing) with the shortcut shown beside them |
| Keyboard shortcuts dialog | Label and shortcut text for every command that has keys |
| Settings, Keyboard shortcuts | The commands whose keys the user can change (`pref`) |

A command is `{ id, label, accel, pref?, keys, target, enabled(state) }`. `accel` is portable (`Mod+K`, where Mod is Command on macOS and Ctrl elsewhere) or `{ mac, win }`. The user's own shortcut (`pref`) replaces the default.

## Who handles the key

Commands marked `keys: 'page'` are run by the page's key handler, so the user can rebind them. The menu shows their shortcut (`registerAccelerator: false`) and runs the same action when the item is chosen. Other commands (Close, zoom, the standard Edit and View roles) are handled by Electron.

Both routes end in one function in `App.tsx` (`runCommand`), so a key press and a menu click can never do different things.

## State

The page reports three facts after every change: a request is open, a snapshot is loaded, chat is available. The main process rebuilds the menu only when they change. Send request is off with no request open, Remove loaded snapshot is off with no snapshot, and Chat is off when chat is unavailable.

## Adding a command

1. Add it to `COMMANDS`, and to `MENU_LAYOUT` for the platforms that show it.
2. If the page runs it, add a `case` in `runCommand` in `App.tsx`.
3. Run `npm test`. The conflict test fails if two commands share a shortcut on a platform, and the menu snapshots (`test/__snapshots__/menu-*.json`) show what changed (`UPDATE_SNAPSHOTS=1` accepts it after review).

Context menus (S51) read the same registry.
