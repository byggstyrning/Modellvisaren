"""Draws the icons of the iPhone app and the web version, with tools/make-icons.py's mark.

* ios/Modellvisaren.swiftpm/Assets.xcassets/AppIcon.appiconset/AppIcon.png - 1024 x 1024,
  the one size iOS 17 and later scale from. The plate fills it (iOS rounds the corners
  itself) and there is no alpha channel: App Store Connect refuses an app icon that has one.
* web/site/icons/icon-180.png (the Home Screen icon Safari takes, apple-touch-icon),
  icon-192.png and icon-512.png (the web manifest's), drawn the same way.

Run:   python tools/make-ios-icons.py      (from anywhere; needs Pillow)
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

spec = importlib.util.spec_from_file_location("make_icons", ROOT / "tools" / "make-icons.py")
make_icons = importlib.util.module_from_spec(spec)
spec.loader.exec_module(make_icons)


def opaque(size: int):
    """The full-bleed tile at `size`, flattened onto its plate: RGB, no alpha."""
    image = make_icons.render(size, size, "tile")
    flat = make_icons.Image.new("RGB", image.size, make_icons.PLATE[:3])
    flat.paste(image, mask=image.getchannel("A"))
    return flat


def main() -> None:
    targets = {
        ROOT / "ios" / "Modellvisaren.swiftpm" / "Assets.xcassets" / "AppIcon.appiconset" / "AppIcon.png": 1024,
        ROOT / "web" / "site" / "icons" / "icon-180.png": 180,
        ROOT / "web" / "site" / "icons" / "icon-192.png": 192,
        ROOT / "web" / "site" / "icons" / "icon-512.png": 512,
    }
    for path, size in targets.items():
        path.parent.mkdir(parents=True, exist_ok=True)
        image = opaque(size)
        assert image.mode == "RGB" and image.size == (size, size)
        image.save(path, optimize=True)
        print(f"{path.relative_to(ROOT)}  {size} x {size}")


if __name__ == "__main__":
    main()
