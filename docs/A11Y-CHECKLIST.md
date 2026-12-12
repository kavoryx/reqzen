# Accessibility checklist (S55)

Accessibility is a release gate. Each item below names the automatic test that guards it and, where a person has to look, the script to follow. The keyboard map is in `KEYBOARD-MAP.md` (generated from the command registry).

## Automatic checks

| Doc 12 §5 item | Guarded by |
| --- | --- |
| No text under the platform minimum | `e2e/typography.spec.ts` (every visible text node), `ui/src/styles/styles.test.ts` |
| Every control reachable by keyboard, focus visible | `e2e/a11y-pass.spec.ts` "keyboard walk" (Tab through Home and Settings; each focused control or its container shows an outline or ring); `styles.test.ts` fails if a rule hides an outline without a replacement |
| Names for icons, status badges; live regions for results | axe rules in `e2e/a11y.spec.ts` and `a11y-pass.spec.ts` (every screen, dark theme, every Settings page, chat dock, palette, confirmation dialog); `e2e/a11y-pass.spec.ts` "a finished request is announced"; chat transcript is `role="log"`, toasts are `role="status"`/`"alert"` |
| Contrast in light, dark and high contrast | `ui/src/styles/contrast.test.ts` (every theme and palette, text 4.5:1, accent and status 4.5:1, translucent bars over worst backdrops); axe colour-contrast; forced-colours and `prefers-contrast` rules in `materials.css` |
| 200% zoom without clipping | `e2e/typography.spec.ts` (no sideways scroll, main controls reachable) |
| Reduced motion and reduced transparency | `a11y.css` (global), `e2e/a11y-pass.spec.ts` "reduced motion"; `materials.css` and `lib/materials.js` for transparency |
| Menus and shortcuts match the platform, no conflicts | `test/commands/registry.test.js`, `test/keyboardMap.test.js` |
| Dialog button order, default and cancel | `ui/src/components/ConfirmDialog/confirm.test.ts`, `e2e/dialogs.spec.ts` |

## Manual script 1: keyboard only (about 10 minutes)
Do this with the mouse put away, on macOS and on Windows.
1. Start Reqzen. Press Tab: focus moves through the top bar, the Ask box and the cards in a sensible order, and you can always see where it is.
2. Press `⌘K` / `Ctrl+K`, type "settings", press Enter: Settings opens. Press Esc: nothing is left open.
3. In Settings, press `/`, type "density", press Enter: the Density control has focus. Use Space or Enter to change it.
4. Open the sample (Tab to "Open the sample", Enter). Move through the catalog, open `/health` with Enter, press `⌘↵` / `Ctrl+Enter` to send.
5. Press Shift+F10 (or the Menu key) on a catalog row: a menu opens; arrows move, Enter runs an item, Esc closes and focus returns to the row.
6. Open a confirmation (File › Remove loaded snapshot). Cancel has focus. Tab stays inside the dialog. Esc cancels.
7. Press `⌘J` / `Ctrl+J`: the chat opens with focus in the message box. Esc closes it.
Pass: you never need the mouse, never lose sight of focus, and Esc always gets you out.

## Manual script 2: screen reader smoke test (about 15 minutes)
macOS: VoiceOver (`⌘F5`). Windows: Narrator (`Win+Ctrl+Enter`) or NVDA.
1. Home: you hear the heading, then the Ask box with its label and hint. The "Nothing leaves this computer" sentence is read.
2. Send the sample `/health` request: after it finishes you hear "Request succeeded, status 200 in N milliseconds." and nothing from the response body.
3. Toggle "Notify me when work finishes" in Settings › Appearance: you hear its name and whether it is checked.
4. Theme, Accent colour and Density are announced as groups, and each button has its own name ("Follow system", "Ocean blue", "Compact").
5. Open the chat, send a message: new messages are read once. A blocked plan is read as an alert.
6. Icon-only buttons (settings gear, close, more actions) each have a name.
Pass: every control has a name and a role, results are announced without being asked, and nothing sensitive is spoken.

## Record
Record the date, platform, assistive technology and tester at the bottom of each run. A screen-reader run is needed once per platform before each release.

| Date | Platform | Assistive technology | Script | Tester | Result |
| --- | --- | --- | --- | --- | --- |
|  |  |  |  |  |  |
