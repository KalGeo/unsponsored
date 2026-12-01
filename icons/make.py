#!/usr/bin/env python3
"""Draws the Unsponsored icon: the site's label, struck out.

    python3 icons/make.py          (needs Pillow)

Writes icon.svg and icon-small.svg (the drawings) and the PNGs the manifest names.
There are two drawings on purpose: at 16 and 32 px the label and the strike are
bolder, or they turn to mush.
"""
from pathlib import Path
from PIL import Image, ImageDraw

INK, PAPER, ACCENT = '#16181D', '#F4F5F7', '#FFD43B'
HERE = Path(__file__).parent

# On a 128 grid: the label (x0, y0, x1, y1, radius) and the two strokes of the strike
# (from, to, width), the wide one in the tile's colour so the strike stands clear of the label.
DRAWINGS = {
    'icon': {'label': (20, 44, 108, 84, 20), 'gap': ((28, 100), (100, 28), 26), 'strike': ((28, 100), (100, 28), 12)},
    'icon-small': {'label': (12, 38, 116, 90, 26), 'gap': ((27, 101), (101, 27), 36), 'strike': ((26.5, 101.5), (101.5, 26.5), 18)},
}
SIZES = {16: 'icon-small', 32: 'icon-small', 48: 'icon', 96: 'icon', 128: 'icon'}


def svg(d):
    def stroke(line, colour):
        (x0, y0), (x1, y1), w = line
        return f'<path d="M{x0} {y0} L{x1} {y1}" stroke="{colour}" stroke-width="{w}" stroke-linecap="round"/>'
    x0, y0, x1, y1, r = d['label']
    return (f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">'
            f'<rect width="128" height="128" rx="28" fill="{INK}"/>'
            f'<rect x="{x0}" y="{y0}" width="{x1 - x0}" height="{y1 - y0}" rx="{r}" fill="{PAPER}"/>'
            f'{stroke(d["gap"], INK)}{stroke(d["strike"], ACCENT)}</svg>\n')


def png(d, size, over=8):
    k = size * over / 128                      # drawn large, then scaled down, for smooth edges
    img = Image.new('RGBA', (size * over, size * over), (0, 0, 0, 0))
    g = ImageDraw.Draw(img)

    def stroke(line, colour):
        (x0, y0), (x1, y1), w = line
        g.line([(x0 * k, y0 * k), (x1 * k, y1 * k)], fill=colour, width=round(w * k))
        for x, y in ((x0, y0), (x1, y1)):
            g.ellipse([(x - w / 2) * k, (y - w / 2) * k, (x + w / 2) * k, (y + w / 2) * k], fill=colour)

    g.rounded_rectangle([0, 0, 128 * k - 1, 128 * k - 1], radius=28 * k, fill=INK)
    x0, y0, x1, y1, r = d['label']
    g.rounded_rectangle([x0 * k, y0 * k, x1 * k, y1 * k], radius=r * k, fill=PAPER)
    stroke(d['gap'], INK)
    stroke(d['strike'], ACCENT)
    return img.resize((size, size), Image.LANCZOS)


for name, d in DRAWINGS.items():
    (HERE / f'{name}.svg').write_text(svg(d))
for size, name in SIZES.items():
    img = png(DRAWINGS[name], size)
    if size == 128:                            # the store's image: 96px of artwork, 16px clear all round
        img = Image.new('RGBA', (128, 128), (0, 0, 0, 0))
        img.paste(png(DRAWINGS[name], 96), (16, 16))
    img.save(HERE / f'icon-{size}.png')
print('wrote', ', '.join(sorted(p.name for p in HERE.glob('icon*'))))
