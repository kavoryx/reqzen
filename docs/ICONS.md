# Icons (step S49)

Reqzen draws every icon from one set of original SVGs on a 16 x 16 grid. There are no glyph or emoji icons in the UI.

## Using an icon

```tsx
import { Icon } from '../../components/Icon/index.tsx';

<button type="button" aria-label="Settings"><Icon name="settings" /></button>   // decorative: the button carries the name
<Icon name="lock" size={12} label="Needs a permission" />                         // standalone: role="img" with a name
```

- `name` is one of the ids in `ui/src/components/Icon/icons.ts` (`ICON_NAMES`).
- `size` is 16 by default; 20 is the other designed size (the drawing scales cleanly, 12 is used inside small chips).
- With no `label` the icon is `aria-hidden` and `focusable="false"`. A control that holds only an icon must have its own accessible name.
- Colour is always `currentColor`; never put a colour in the SVG data.

## Platform variants

The geometry is shared. The line style comes from `ui/src/styles/icon.css`, keyed on `data-platform` on the root element:

| Platform | Stroke | Caps and joins |
| --- | --- | --- |
| macOS, Linux | 1.5 | round |
| Windows | 1.25 | square, mitred |

Because the variants are style only, they live in the stylesheet rather than in separate `mac.ts` and `win.ts` modules.

## Adding an icon

1. Add an entry to `ICONS` in `icons.ts`: `stroke` for outlines, `fill` for solid parts (dots are drawn as circle paths, not zero-length lines, so they look the same with round and square caps).
2. Draw it on the 16 grid, keep about 2 units of padding, and do not copy an icon from another set.
3. Run `npm run test:ui`. The icon test renders every id, checks the path characters, and fails on any glyph or emoji icon left in the UI source.

## What stays as text

Keyboard key names are text, not icons: the Command, Option, Control and Shift symbols and the arrow keys (shortcut labels, "Navigate with ↑ ↓", the Return hint). A spaced breadcrumb separator such as "Setting › Request planning" is prose. Everything else, including the multiplication sign used as a close button, is an icon.

## The application icon

| File | Used for |
| --- | --- |
| `build/icon-mac.png` | The macOS Dock icon (set in `main.js`) and the packaged macOS app (`mac.icon` in `release.config.json`) |
| `build/icon.png` | The window icon on Windows and Linux and the Windows installer |

`icon-mac.png` follows the macOS icon grid: a 1024 x 1024 canvas, the art inset to 824 x 824 with 100 pixels around it, and a soft shadow underneath. A full-bleed icon looks larger than other apps in the Dock and Finder. `test/iconAssets.test.js` checks the size, the margins and the wiring.

The Dock icon is set as early as possible, so a development run (`npm start`) shows Electron's own atom icon only for an instant. Background test runs (`npm run e2e:bg`, which sets `REQZEN_E2E_HIDDEN=1` in a development build) hide the Dock icon entirely, so no Electron icons bounce while the suite runs.

To rebuild `icon-mac.png` from `icon.png`, crop `icon.png` to its art, scale it to 824 x 824, paste it at (100, 100) on a transparent 1024 canvas over a blurred shadow (14 px blur, 12 px down, 30 % black).

## The logo in the top bar

The detailed mark (`website/reqzen-mark.svg`: ring, circuit lines, dots, glow) is for large sizes: the website, the loading screen and the app icon. At 22 px its dots and thin lines turn to noise, so the top bar uses `ui/src/assets/reqzen-mark-small.svg`: the same magnifier and chevron with thick strokes, no glow filter and no tiny dots, and a hairline edge instead of a coloured shadow.

On macOS the traffic lights are centred on the 56 px bar (`lib/windowOptions.js`: 12 px circles starting 22 px from the top) so they line up with the logo, the search box and the buttons. The brand starts 18 px after the last light. `test/windowOptions.test.js` reads the bar height from the stylesheet and fails if the two drift apart.
