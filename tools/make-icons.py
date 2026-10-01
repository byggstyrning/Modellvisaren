"""Draws Modellvisaren's whole icon set into app/Assets/.

The mark is an isometric cube, drawn as an outline, with its top face filled in:
an element with one face picked. The style follows Koordinatverktyget
(tools/make-icons.py there): a white mark on the dark #1B1B1B plate, rendered
large and scaled down for soft edges.

Which file gets which treatment:

* Tiles - `Square150x150Logo*`, `Square44x44Logo.png` and its `scale-*`,
  `Square44x44Logo.targetsize-N.png` (the plated ones), `Wide310x150Logo*`,
  `StoreLogo*` and `app.png` (256 x 256): full-bleed plate, mark centred.
* `Square44x44Logo.targetsize-N_altform-unplated.png` and
  `..._altform-lightunplated.png`: what Explorer, the taskbar and desktop
  shortcuts show, with nothing drawn behind them. A bare white mark vanishes on
  a light background, so these get their own rounded plate. `app.ico`
  (ApplicationIcon in the csproj) gets the same rounded plate, every frame drawn
  at its own size so the lines stay a whole pixel wide at 16 x 16.
* `SplashScreen*`: transparent, with a square plate half the height in the
  middle (the same layout as Koordinatverktyget's splash).
* `TitleBarIcon*`: the mark alone, white on transparent. MainWindow.xaml shows
  it with ShowAsMonochrome, so only alpha counts - the outline plus the solid
  face is the silhouette.

The script only overwrites files that already exist (plus `app.png`), and keeps
every file's pixel size: the sizes come from the files on disk, not from a list
here. Anything under app/Assets/viewer/ is never touched.

Run:   python tools/make-icons.py
Needs: Pillow.
"""

from __future__ import annotations

import math
import re
from pathlib import Path

from PIL import Image, ImageDraw

ASSETS = Path(__file__).resolve().parent.parent / "app" / "Assets"

PLATE = (27, 27, 27, 255)       # #1B1B1B, same dark tone as the sister apps
MARK = (255, 255, 255, 255)
CORNER_RADIUS = 0.18            # rounded plate, fraction of the side
STROKE = 0.06                   # outline width, fraction of the mark's height
MIN_STROKE_PX = 1.15            # never thinner than this in final pixels
OVERSAMPLING = 8

# Mark height as a fraction of the box it is drawn in.
MARK_ON_TILE = 0.60
MARK_ON_ROUNDED = 0.66
MARK_ALONE = 0.94               # title bar: as large as the box allows
SMALL_MARK_PX = 40              # marks shorter than this are pixel-snapped
SMALL_BOX_PX = 32               # boxes this small get a bigger mark
MARK_ON_SMALL = 0.78            # ...this big, on tiles and the rounded plate
SPLASH_PLATE = 0.50             # splash plate side, fraction of the image height

ICO_SIZES = (16, 24, 32, 48, 64, 128, 256)
APP_PNG = 256

COS30 = math.cos(math.radians(30))


# ------------------------------------------------------------------ geometry

def _intersect(p1, d1, p2, d2):
    """Intersection of the lines p1 + t*d1 and p2 + s*d2."""
    cross = d1[0] * d2[1] - d1[1] * d2[0]
    t = ((p2[0] - p1[0]) * d2[1] - (p2[1] - p1[1]) * d2[0]) / cross
    return (p1[0] + t * d1[0], p1[1] + t * d1[1])


def _inset(polygon, distances):
    """Moves edge i of a convex polygon inwards by distances[i].

    Edge i runs from polygon[i] to polygon[i + 1]. Used to hollow a face so
    that its outer edges keep a full stroke and the edges it shares with a
    neighbouring face get half a stroke from each side.
    """
    n = len(polygon)
    cx = sum(p[0] for p in polygon) / n
    cy = sum(p[1] for p in polygon) / n
    lines = []
    for i in range(n):
        a, b = polygon[i], polygon[(i + 1) % n]
        dx, dy = b[0] - a[0], b[1] - a[1]
        length = math.hypot(dx, dy)
        nx, ny = -dy / length, dx / length
        # Point the normal at the centroid, whatever the winding.
        if (cx - a[0]) * nx + (cy - a[1]) * ny < 0:
            nx, ny = -nx, -ny
        lines.append(((a[0] + nx * distances[i], a[1] + ny * distances[i]), (dx, dy)))
    return [
        _intersect(*lines[i - 1], *lines[i])
        for i in range(n)
    ]


def draw_mark(layer: Image.Image, cx: float, cy: float, height: float, stroke: float) -> None:
    """The cube, centred on (cx, cy), `height` tall, outline `stroke` wide."""
    r = height / 2
    top = (cx, cy - r)
    upper_right = (cx + r * COS30, cy - r / 2)
    lower_right = (cx + r * COS30, cy + r / 2)
    bottom = (cx, cy + r)
    lower_left = (cx - r * COS30, cy + r / 2)
    upper_left = (cx - r * COS30, cy - r / 2)
    centre = (cx, cy)

    draw = ImageDraw.Draw(layer)
    # The whole silhouette solid; the top face stays that way (the picked face).
    draw.polygon((top, upper_right, lower_right, bottom, lower_left, upper_left), fill=MARK)

    clear = (0, 0, 0, 0)
    half = stroke / 2
    # Left face: upper_left -> centre -> bottom -> lower_left. The edges shared
    # with the top face and the right face are inner edges.
    left = (upper_left, centre, bottom, lower_left)
    # Right face: centre -> upper_right -> lower_right -> bottom.
    right = (centre, upper_right, lower_right, bottom)
    # The edge against the solid top face gets a full stroke so the picked face
    # reads as its own shape; the shared vertical edge gets half from each side.
    draw.polygon(_inset(left, (stroke, half, stroke, stroke)), fill=clear)
    draw.polygon(_inset(right, (stroke, stroke, stroke, half)), fill=clear)


# ------------------------------------------------------------------ rendering

def _stroke_for(mark_height_px: float) -> float:
    """Stroke in final pixels for a mark this tall."""
    return max(STROKE * mark_height_px, MIN_STROKE_PX)


def render(width: int, height: int, kind: str) -> Image.Image:
    """One image of `width` x `height` final pixels.

    kind: "tile" (full-bleed plate), "rounded" (rounded square plate),
    "splash" (transparent, centred square plate) or "alone" (mark only).
    """
    s = OVERSAMPLING
    big = Image.new("RGBA", (width * s, height * s), (0, 0, 0, 0))
    draw = ImageDraw.Draw(big)
    cx, cy = width * s / 2, height * s / 2

    if kind == "tile":
        draw.rectangle((0, 0, width * s, height * s), fill=PLATE)
        box = min(width, height)
        mark_h = (MARK_ON_SMALL if box <= SMALL_BOX_PX else MARK_ON_TILE) * box
    elif kind == "rounded":
        side = min(width, height) * s
        draw.rounded_rectangle(
            (cx - side / 2, cy - side / 2, cx + side / 2 - 1, cy + side / 2 - 1),
            radius=CORNER_RADIUS * side,
            fill=PLATE,
        )
        box = min(width, height)
        mark_h = (MARK_ON_SMALL if box <= SMALL_BOX_PX else MARK_ON_ROUNDED) * box
    elif kind == "splash":
        side = round(SPLASH_PLATE * height)
        draw.rectangle(
            (cx - side * s / 2, cy - side * s / 2, cx + side * s / 2 - 1, cy + side * s / 2 - 1),
            fill=PLATE,
        )
        mark_h = MARK_ON_TILE * side
    elif kind == "alone":
        mark_h = MARK_ALONE * min(width, height)
    else:
        raise ValueError(kind)

    # Work in final pixels from here, then scale up.
    mx, my = width / 2, height / 2
    stroke = _stroke_for(mark_h)
    if mark_h < SMALL_MARK_PX:
        # Small marks are pixel-snapped, or every line lands across two pixel
        # columns and the cube turns grey: a whole-pixel stroke, the centre
        # line on a pixel centre, and the outer vertical edges on pixel borders.
        stroke = max(round(stroke), 1)
        mx = math.floor(width / 2) + (0.5 if stroke % 2 else 0.0)
        half_width = max(round(mark_h / 2 * COS30 - (mx % 1)), 2) + (mx % 1)
        mark_h = 2 * half_width / COS30
    mark = Image.new("RGBA", big.size, (0, 0, 0, 0))
    draw_mark(mark, mx * s, my * s, mark_h * s, stroke * s)
    big = Image.alpha_composite(big, mark)
    # BOX averages each block exactly; LANCZOS rings and smears small sizes.
    return big.resize((width, height), Image.BOX)


def kind_of(name: str) -> str:
    if name.startswith("TitleBarIcon"):
        return "alone"
    if name.startswith("SplashScreen"):
        return "splash"
    if re.search(r"_altform-(light)?unplated\.png$", name):
        return "rounded"
    if re.match(r"(Square150x150Logo|Square44x44Logo|Wide310x150Logo|StoreLogo)", name):
        return "tile"
    raise SystemExit(f"Don't know how to draw {name}; add it to kind_of().")


def main() -> None:
    written = 0
    for path in sorted(ASSETS.glob("*.png")):  # top level only: never viewer/
        if path.name == "app.png":
            continue
        with Image.open(path) as old:
            size = old.size
        image = render(*size, kind_of(path.name))
        assert image.size == size
        image.save(path)
        written += 1

    render(APP_PNG, APP_PNG, "tile").save(ASSETS / "app.png")
    written += 1

    frames = [render(n, n, "rounded") for n in ICO_SIZES]
    frames[-1].save(
        ASSETS / "app.ico",
        sizes=[(n, n) for n in ICO_SIZES],
        append_images=frames[:-1],
    )
    written += 1

    print(f"Wrote {written} files in {ASSETS}")


if __name__ == "__main__":
    main()
