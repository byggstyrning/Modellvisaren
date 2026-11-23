"""Makes the package Swift Playgrounds on the iPad opens, builds and uploads to TestFlight.

    python3 ios/package.py              (on CT 100; the site serves the result)

It copies ios/Modellvisaren.swiftpm, writes into the copy what the repository leaves out -
the team, the bundle id, the version, a build number one higher than the last, and the
server's address - and zips it to /srv/modellvisaren/site/ipad/Modellvisaren.zip, which
Safari on the iPad downloads from https://<server>/ipad/Modellvisaren.zip.

What it writes comes from /srv/modellvisaren/config/ios.env (outside the repository):

    TEAM_ID=ABCDE12345                       the Apple developer team (developer.apple.com, Membership)
    BUNDLE_ID=se.byggstyrning.modellvisaren  fixed for good at the first upload
    SERVER=https://pve.<tailnet>.ts.net:8444/
    VERSION=1.0                              the version TestFlight shows

The build number is kept in /srv/modellvisaren/config/ios-build: App Store Connect refuses a
build number it has had before, so it only ever goes up. Nothing on the iPad is changed by
hand: Swift Playgrounds may rewrite Package.swift when its settings are touched.
"""

from __future__ import annotations

import re
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT / "Modellvisaren.swiftpm"
CONFIG = Path("/srv/modellvisaren/config")
OUT = Path("/srv/modellvisaren/site/ipad")


def read_config() -> dict[str, str]:
    path = CONFIG / "ios.env"
    if not path.exists():
        sys.exit(f"No {path}: write TEAM_ID, BUNDLE_ID, SERVER and VERSION into it (see this script's header).")
    values = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            key, value = line.split("=", 1)
            values[key.strip()] = value.strip()
    missing = [key for key in ("TEAM_ID", "BUNDLE_ID", "SERVER") if not values.get(key)]
    if missing:
        sys.exit(f"{path} lacks {', '.join(missing)}.")
    if not re.fullmatch(r"[A-Z0-9]{10}", values["TEAM_ID"]):
        sys.exit(f"TEAM_ID {values['TEAM_ID']!r} is not a team id (ten letters and digits).")
    if not re.fullmatch(r"[A-Za-z0-9.-]+", values["BUNDLE_ID"]):
        sys.exit(f"BUNDLE_ID {values['BUNDLE_ID']!r} is not a bundle id.")
    if not values["SERVER"].startswith("https://"):
        sys.exit(f"SERVER {values['SERVER']!r}: the app reaches the server over https.")
    values.setdefault("VERSION", "1.0")
    return values


def next_build() -> int:
    counter = CONFIG / "ios-build"
    last = int(counter.read_text().strip()) if counter.exists() else 0
    build = last + 1
    counter.write_text(f"{build}\n")
    return build


def stamp(text: str, pattern: str, value: str, what: str) -> str:
    stamped, count = re.subn(pattern, lambda m: f'{m.group(1)}"{value}"', text)
    if count != 1:
        sys.exit(f"Package.swift: found {count} {what}, expected one.")
    return stamped


def main() -> None:
    config = read_config()
    build = next_build()
    with tempfile.TemporaryDirectory() as tmp:
        copy = Path(tmp) / "Modellvisaren.swiftpm"
        shutil.copytree(SOURCE, copy, ignore=shutil.ignore_patterns(".DS_Store", ".build", ".swiftpm"))
        manifest = copy / "Package.swift"
        text = manifest.read_text(encoding="utf-8")
        text = stamp(text, r'(teamIdentifier: )"[^"]*"', config["TEAM_ID"], "teamIdentifier")
        text = stamp(text, r'(bundleIdentifier: )"[^"]*"', config["BUNDLE_ID"], "bundleIdentifier")
        text = stamp(text, r'(displayVersion: )"[^"]*"', config["VERSION"], "displayVersion")
        text = stamp(text, r'(bundleVersion: )"[^"]*"', str(build), "bundleVersion")
        manifest.write_text(text, encoding="utf-8")
        settings = copy / "Core" / "Config.swift"
        server = config["SERVER"].replace("\\", "").replace('"', "")
        stamped, count = re.subn(r'(defaultServer = )"[^"]*"', lambda m: f'{m.group(1)}"{server}"', settings.read_text(encoding="utf-8"))
        if count != 1:
            sys.exit("Config.swift: no defaultServer to set.")
        settings.write_text(stamped, encoding="utf-8")

        OUT.mkdir(parents=True, exist_ok=True)
        target = OUT / f"Modellvisaren-{config['VERSION']}-{build}.zip"
        with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED) as archive:
            for path in sorted(copy.rglob("*")):
                archive.write(path, path.relative_to(Path(tmp)).as_posix())
        latest = OUT / "Modellvisaren.zip"
        shutil.copyfile(target, latest)
    for old in sorted(OUT.glob("Modellvisaren-*.zip"), key=lambda p: p.stat().st_mtime)[:-5]:
        old.unlink()
    print(f"{target.name}: version {config['VERSION']} build {build}, team {config['TEAM_ID']}, "
          f"{config['BUNDLE_ID']}, server {server}")
    print(f"the iPad downloads it from {server.rstrip('/')}/ipad/Modellvisaren.zip")


if __name__ == "__main__":
    main()
