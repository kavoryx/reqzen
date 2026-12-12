# Type scale and density (step S48)

All text sizes come from tokens in `ui/src/styles/tokens.css`, set per platform by `<html data-platform="mac|win|linux">` (already set by the app).

| Token | macOS | Windows and Linux |
| --- | --- | --- |
| `--text-caption` (smallest text) | 11px | 12px |
| `--text-footnote` | 12px | 13px |
| `--text-body` | 13px | 14px |
| `--text-subheadline` | 14px | 15px |
| `--text-headline` | 16px | 17px |
| `--text-title` | 22px | 24px |

The older `--font-size-2xs`, `-xs`, `-sm`, `-md`, `-base` and `-lg` names still work and now point at this scale (`2xs`, `xs` and `sm` are all the caption size). Because they are references, no screen can set text below the platform minimum by using them. Font stacks are `--font-ui` and `--font-mono`: SF Pro on macOS, Segoe UI Variable then Segoe UI on Windows.

## Rules (enforced by `ui/src/styles/styles.test.ts`)

- No literal font size below 11px in any stylesheet, and no inline sizes below 10px in components.
- Every `--font-size-*` token must be a reference to the scale, and the scale must meet the platform minimums and only grow.
- Controls take their height from `--control-height` (34px) and `--control-height-sm` (32px), not fixed values.
- There is no stylelint in the repository, so this unit test is the CSS lint. A stylelint rule can replace it later without changing the rules.

## Density

Settings › Appearance › Density: **Comfortable** (default) or **Compact**. Compact sets `<html data-density="compact">`, which makes controls 28px and 26px tall (never below 24px). Text size is not changed by density; use "Text and interface size" for that.

## Checks

`e2e/typography.spec.ts` measures every visible piece of text on Home, Catalog, the request builder and Settings against the platform minimum, checks both densities, and checks that nothing scrolls sideways at 200% zoom (screenshots are attached to the test report).
