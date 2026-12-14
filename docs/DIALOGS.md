# Dialogs and context menus (S51)

## Confirmations
Every confirmation uses `ConfirmDialog` (or `confirmAction()` for code that is not a component). There is no `window.confirm` and no inline "are you sure" panel left; a test fails if one comes back.

A confirmation says three things: **What** will change, **Where** (this computer, a server) and, for requests, **Which environment**; then **what happens** next.

Rules, all in `ui/src/components/ConfirmDialog/model.ts`:

- The title is a question. The confirm button names the action ("Delete flow"), never "OK" or "Yes".
- Cancel is the default button for every tone. Enter on a fresh dialog cancels.
- Button order follows the platform: Windows puts the confirming button first; macOS and Linux put Cancel first.
- Tones: `caution` (primary button), `destructive` and `production` (danger button). Production requires an environment name and shows a PROD banner.
- macOS shows the dialog as a sheet hanging from the top of the window; other platforms show a centred content dialog.
- Focus returns to the control that opened the dialog.

The native "Open this link?" prompt uses the same What / Where / Address wording.

## Context menus
Right-click, the Menu key and Shift+F10 open the same menu on a row. Arrow keys, Home and End move, Enter or click runs an item, Escape closes and returns focus, Tab closes. Disabled items are skipped.

Targets (only actions that already exist): catalog rows (Open request, Copy path, Hide from catalog) and request-history rows (Show this run, Copy path). Duplicate, copy-as-code and delete on catalog items do not exist in the product, so they are not offered.
