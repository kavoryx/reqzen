import { blend, contrastRatio, parseHex, readableOn, toHex } from './contrast.ts';
import type { Rgb } from './contrast.ts';

export interface DerivedAccent { accent: string; hover: string; soft: string; ring: string; onAccent: string }

/** "RRGGBB" or "RRGGBBAA" or "#RRGGBB" from the operating system, as a colour. Null when it is not one. */
export function parseSystemAccent(value: unknown): Rgb | null {
  if (typeof value !== 'string') return null;
  const hex = value.trim().replace(/^#/, '');
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) return null;
  return parseHex(`#${hex.slice(0, 6)}`);
}

/**
 * The accent set for the system colour on this theme's surface. The system colour is moved just far enough that
 * text in the accent reaches 4.5:1 on the surface and the label on a filled accent reaches 4.5:1 too, keeping the hue.
 * Environment colours are not touched: they stay fixed semantic colours.
 */
export function deriveAccent(system: Rgb, surface: Rgb, dark: boolean): DerivedAccent {
  // The label is white on light themes and the deep navy of tokens.css on dark ones, so hover (darker on light, lighter on dark)
  // only ever increases the label's contrast.
  const label: Rgb = dark ? { r: 11, g: 18, b: 32 } : { r: 255, g: 255, b: 255 };
  const toward: Rgb = dark ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 };
  let base = readableOn(system, surface, 4.5);
  // Both pairs must hold; nudge further in the same direction until they do (rare, only for mid-lightness colours).
  for (let step = 1; step <= 100 && contrastRatio(base, label) < 4.5; step += 1) base = blend(toward, base, 0.02);
  const hover = blend(toward, base, 0.14);
  return {
    accent: toHex(base),
    hover: toHex(hover),
    soft: toHex(blend(base, surface, dark ? 0.2 : 0.12)),
    ring: toHex(blend(base, surface, 0.75)),
    onAccent: toHex(label),
  };
}
