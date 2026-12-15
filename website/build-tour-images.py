#!/usr/bin/env python3
"""Rebuild the website tour images from the e2e visual baselines.

    python3 website/build-tour-images.py [darwin|win32]

Reads e2e/baselines/<platform>/visual.spec.ts/<screen>-1920x1080-<theme>.png,
paints over the pink "masked" regions the visual tests use to hide
volatile text, and writes website/screenshots/tour-<screen>-<theme>.webp
plus a 1200x630 social card. Needs Pillow and numpy.
"""
import sys
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
PLATFORM = sys.argv[1] if len(sys.argv) > 1 else "darwin"
SRC = ROOT / "e2e" / "baselines" / PLATFORM / "visual.spec.ts"
OUT = ROOT / "website" / "screenshots"
SCREENS = ("home", "catalog", "settings")
THEMES = ("light", "dark")


def unmask(img):
    """Fill each magenta mask box with the colour just right of it, row by row."""
    a = np.array(img.convert("RGB"))
    # Playwright paints masks (234, 51, 247); allow a small tolerance.
    mask = (abs(a[..., 0].astype(int) - 234) < 6) & (abs(a[..., 1].astype(int) - 51) < 6) & (abs(a[..., 2].astype(int) - 247) < 6)
    for _ in range(3):  # grow by 3px to cover the anti-aliased edge and shadow
        grown = mask.copy()
        grown[1:] |= mask[:-1]; grown[:-1] |= mask[1:]
        grown[:, 1:] |= mask[:, :-1]; grown[:, :-1] |= mask[:, 1:]
        mask = grown
    shadow = mask.copy()  # masks carry a soft drop shadow below and beside them
    for k in range(1, 15):
        shadow[k:] |= mask[:-k]
    for k in range(1, 7):
        shadow[:, k:] |= mask[:, :-k]; shadow[:, :-k] |= mask[:, k:]
    mask = shadow
    seen = np.zeros(mask.shape, bool)
    h, w = mask.shape
    for y0, x0 in zip(*np.nonzero(mask)):
        if seen[y0, x0]:
            continue
        queue, cells = deque([(y0, x0)]), []
        seen[y0, x0] = True
        while queue:
            y, x = queue.popleft()
            cells.append((y, x))
            for ny, nx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not seen[ny, nx]:
                    seen[ny, nx] = True
                    queue.append((ny, nx))
        ys, xs = zip(*cells)
        side = min(max(xs) + 3, w - 1)  # sample the flat background right of the box
        for y in range(min(ys), max(ys) + 1):
            a[y, min(xs):max(xs) + 1] = a[y, side]
    return Image.fromarray(a)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for screen in SCREENS:
        for theme in THEMES:
            src = SRC / f"{screen}-1920x1080-{theme}.png"
            if not src.exists():
                sys.exit(f"missing baseline: {src}")
            img = unmask(Image.open(src)).resize((1600, 900), Image.LANCZOS)
            img.save(OUT / f"tour-{screen}-{theme}.webp", "WEBP", quality=86, method=6)
            print("wrote", OUT / f"tour-{screen}-{theme}.webp")
    card = unmask(Image.open(SRC / "home-1920x1080-dark.png")).crop((0, 0, 1920, 1008))
    card.resize((1200, 630), Image.LANCZOS).save(OUT / "social.png", optimize=True)
    print("wrote", OUT / "social.png")


if __name__ == "__main__":
    main()
