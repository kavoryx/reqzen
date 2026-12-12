/** WCAG contrast helpers. Pure, so every theme can be checked in a unit test. */

export interface Rgb { r: number; g: number; b: number }

export function parseHex(value: string): Rgb | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!m) return null;
  const hex = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  return { r: parseInt(hex.slice(0, 2), 16), g: parseInt(hex.slice(2, 4), 16), b: parseInt(hex.slice(4, 6), 16) };
}

export function toHex({ r, g, b }: Rgb): string {
  const h = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}

const channel = (v: number) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };

export function luminance({ r, g, b }: Rgb): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG contrast ratio, 1 to 21. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** `top` drawn over `bottom` at `alpha` (0 to 1). */
export function blend(top: Rgb, bottom: Rgb, alpha: number): Rgb {
  return { r: top.r * alpha + bottom.r * (1 - alpha), g: top.g * alpha + bottom.g * (1 - alpha), b: top.b * alpha + bottom.b * (1 - alpha) };
}

/**
 * A readable version of `colour` on `surface`: unchanged when it already reaches `target`, otherwise moved toward black
 * (on a light surface) or white (on a dark one) just far enough. Keeps the hue, so a system accent stays recognisable.
 */
export function readableOn(colour: Rgb, surface: Rgb, target = 4.5): Rgb {
  if (contrastRatio(colour, surface) >= target) return colour;
  const toward: Rgb = luminance(surface) > 0.5 ? { r: 0, g: 0, b: 0 } : { r: 255, g: 255, b: 255 };
  for (let step = 1; step <= 100; step += 1) {
    const candidate = blend(toward, colour, step / 100);
    if (contrastRatio(candidate, surface) >= target) return candidate;
  }
  return toward;
}

/** Black or white, whichever reads better on `background`. */
export function textOn(background: Rgb): Rgb {
  return contrastRatio({ r: 255, g: 255, b: 255 }, background) >= contrastRatio({ r: 0, g: 0, b: 0 }, background) ? { r: 255, g: 255, b: 255 } : { r: 0, g: 0, b: 0 };
}
