# Materials, accent and contrast (S53)

## Materials
`lib/materials.js` decides what the window is made of:

| Situation | Result |
| --- | --- |
| macOS | vibrancy (`sidebar` material) |
| Windows 11 (build 22000 or later) | Mica |
| Windows 10, Linux, or an Electron that lacks the call | solid |
| "Reduce transparency" is on | solid |
| A high-contrast theme is on | solid |

The decision is remade when the system settings change, and the window is updated without a restart. If a call to the operating system fails, the page simply keeps its solid look.

Only the top bar and the sidebar are ever see-through (`ui/src/styles/materials.css`, 84% opaque). They hold short labels. The work area, dialogs, tables and the chat dock keep solid backgrounds, so dense text never sits on a translucent layer. A test reads the stylesheet and fails if any other element becomes translucent, and checks text contrast on the bars over the worst backdrop each appearance can produce (against a pure-opposite extreme at the 3:1 floor).

For screenshot tests, development builds honour `REQZEN_MATERIAL=none|vibrancy|mica`; the test launcher sets `none`. A packaged app ignores it.

## System accent
The Appearance page has a **Follow system** colour. The main process reads the operating system's accent colour; the page moves it just far enough that accent text reaches 4.5:1 on the current surface and the label on a filled accent reaches 4.5:1 too, keeping the hue (`ui/src/lib/accent.ts`). Environment colours (dev, test, prod) are not touched: they stay fixed, with text labels. Linux has no system accent, so the choice does nothing there.

## Contrast
`ui/src/styles/contrast.test.ts` reads `tokens.css` and checks every theme (light, dark, system-dark) with every palette: text and muted text 4.5:1 on all surfaces, the accent 4.5:1, status colours 4.5:1, captions 3:1, and the label on a filled accent or danger fill 4.5:1.

That test found a real defect: in dark themes the white text on primary buttons was 1.7 to 2.4:1 on the light dark-mode accents. Filled accents now take their label from `--on-accent` and `--on-danger` (white on light themes, deep navy on dark ones).

Higher contrast: `prefers-contrast: more` strengthens borders, uses plain text colours and a 3 px focus ring. Forced colours (Windows high-contrast themes) use system colours, keep control outlines visible and make every bar solid.
