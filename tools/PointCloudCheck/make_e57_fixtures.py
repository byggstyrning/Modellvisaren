"""Writes the E57 fixtures tools/PointCloudCheck checks the reader against, with libE57Format (pye57).

    python tools/PointCloudCheck/make_e57_fixtures.py      (dev only: pip install pye57 numpy)

Each fixture is made of points generated here, written by the reference library, and comes with what a
correct reader must get back from it (fixtures/<name>.json): the valid points' count, their sums and bounds
in world coordinates (every scan's pose applied), and the sums of their intensity (0..1) and colour (0..255).
The files are committed; this is how they were made. What each covers:

  bits.e57      ScaledInteger coordinates of 11, 13 and 17 bits (not byte-aligned), an 11-bit Integer
                intensity, 8-bit colour, a pose turned 90 degrees and moved, 70 000 points (many packets)
  scans.e57     two scans: spherical coordinates as doubles with a sphericalInvalidState (some points invalid)
                and no colour; then single-float cartesian with a constant (0-bit) colour channel, no intensity
"""
import json
import math
import os
import sys

import numpy as np
from pye57 import libe57

HERE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fixtures")
RNG = np.random.default_rng(20261118)


def quat_matrix(w, x, y, z):
    n = math.sqrt(w * w + x * x + y * y + z * z)
    w, x, y, z = w / n, x / n, y / n, z / n
    return np.array([
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
    ])


def new_file(path):
    imf = libe57.ImageFile(path, "w")
    root = imf.root()
    root.set("formatName", libe57.StringNode(imf, "ASTM E57 3D Imaging Data File"))
    root.set("guid", libe57.StringNode(imf, "{fixture-" + os.path.basename(path) + "}"))
    data3d = libe57.VectorNode(imf, True)
    root.set("data3D", data3d)
    return imf, data3d


def add_scan(imf, data3d, prototype, columns, count, pose=None, limits=None):
    scan = libe57.StructureNode(imf)
    data3d.append(scan)
    scan.set("guid", libe57.StringNode(imf, "{scan-%d}" % data3d.childCount()))
    if pose is not None:
        (w, x, y, z), (tx, ty, tz) = pose
        p = libe57.StructureNode(imf)
        r = libe57.StructureNode(imf)
        for k, v in zip("wxyz", (w, x, y, z)):
            r.set(k, libe57.FloatNode(imf, v))
        t = libe57.StructureNode(imf)
        for k, v in zip("xyz", (tx, ty, tz)):
            t.set(k, libe57.FloatNode(imf, v))
        p.set("rotation", r)
        p.set("translation", t)
        scan.set("pose", p)
    if limits:
        for block, (low_name, high_name, low, high) in limits.items():
            node = libe57.StructureNode(imf)
            node.set(low_name, libe57.FloatNode(imf, low) if isinstance(low, float) else libe57.IntegerNode(imf, low))
            node.set(high_name, libe57.FloatNode(imf, high) if isinstance(high, float) else libe57.IntegerNode(imf, high))
            scan.set(block, node)
    proto = libe57.StructureNode(imf)
    for name, make in prototype:
        proto.set(name, make(imf))
    codecs = libe57.VectorNode(imf, True)
    points = libe57.CompressedVectorNode(imf, proto, codecs)
    scan.set("points", points)
    buffers = libe57.VectorSourceDestBuffer()
    for name, array in columns.items():
        buffers.append(libe57.SourceDestBuffer(imf, name, array, count, True, True))
    writer = points.writer(buffers)
    writer.write(count)
    writer.close()


def summary(world, intensity, colour):
    return {
        "points": int(len(world)),
        "sum": [float(v) for v in world.sum(axis=0)],
        "min": [float(v) for v in world.min(axis=0)],
        "max": [float(v) for v in world.max(axis=0)],
        "intensitySum": None if intensity is None else float(intensity.sum()),
        "colourSum": None if colour is None else [float(v) for v in colour.sum(axis=0)],
    }


def bits():
    n = 70000
    scale = 0.001
    # Raw integer coordinates within the fields' bounds: x 11 bits, y 13 bits, z 17 bits.
    rx = RNG.integers(-1000, 1001, n).astype(np.int64)        # 2001 values: 11 bits
    ry = RNG.integers(-4000, 4001, n).astype(np.int64)        # 8001 values: 13 bits
    rz = RNG.integers(0, 100001, n).astype(np.int64)          # 100001 values: 17 bits
    ri = RNG.integers(0, 2048, n).astype(np.int64)            # 11 bits
    rgb = RNG.integers(0, 256, (n, 3)).astype(np.int64)
    path = os.path.join(HERE, "bits.e57")
    imf, data3d = new_file(path)
    pose = ((math.cos(math.pi / 4), 0.0, 0.0, math.sin(math.pi / 4)), (100.5, -20.25, 7.0))
    add_scan(imf, data3d, [
        ("cartesianX", lambda f: libe57.ScaledIntegerNode(f, 0, -1000, 1000, scale, 0.0)),
        ("cartesianY", lambda f: libe57.ScaledIntegerNode(f, 0, -4000, 4000, scale, 0.0)),
        ("cartesianZ", lambda f: libe57.ScaledIntegerNode(f, 0, 0, 100000, scale, 0.0)),
        ("intensity", lambda f: libe57.IntegerNode(f, 0, 0, 2047)),
        ("colorRed", lambda f: libe57.IntegerNode(f, 0, 0, 255)),
        ("colorGreen", lambda f: libe57.IntegerNode(f, 0, 0, 255)),
        ("colorBlue", lambda f: libe57.IntegerNode(f, 0, 0, 255)),
    ], {
        # Scaled integers are given as scaled values (the buffer does the scaling).
        "cartesianX": rx * scale, "cartesianY": ry * scale, "cartesianZ": rz * scale,
        "intensity": ri, "colorRed": rgb[:, 0].copy(), "colorGreen": rgb[:, 1].copy(), "colorBlue": rgb[:, 2].copy(),
    }, n, pose=pose, limits={
        "intensityLimits": ("intensityMinimum", "intensityMaximum", 0.0, 2047.0),
        "colorLimits": ("colorRedMinimum", "colorRedMaximum", 0, 255),
    })
    imf.close()
    local = np.stack([rx * scale, ry * scale, rz * scale], axis=1)
    world = local @ quat_matrix(*pose[0]).T + np.array(pose[1])
    return summary(world, ri / 2047.0, rgb.astype(float))


def scans():
    path = os.path.join(HERE, "scans.e57")
    imf, data3d = new_file(path)
    # Scan 1: spherical doubles, every 7th point invalid, no colour.
    n1 = 30000
    rng = RNG.uniform(0.5, 30.0, n1)
    az = RNG.uniform(-math.pi, math.pi, n1)
    el = RNG.uniform(-1.2, 1.2, n1)
    inv = np.where(np.arange(n1) % 7 == 0, 2, 0).astype(np.int64)
    inten = RNG.uniform(0.0, 1.0, n1)
    pose1 = ((1.0, 0.0, 0.0, 0.0), (5.0, 6.0, 1.5))
    add_scan(imf, data3d, [
        ("sphericalRange", lambda f: libe57.FloatNode(f, 0.0, libe57.FloatPrecision.E57_DOUBLE, 0.0, 100.0)),
        ("sphericalAzimuth", lambda f: libe57.FloatNode(f, 0.0, libe57.FloatPrecision.E57_DOUBLE, -math.pi, math.pi)),
        ("sphericalElevation", lambda f: libe57.FloatNode(f, 0.0, libe57.FloatPrecision.E57_DOUBLE, -math.pi / 2, math.pi / 2)),
        ("sphericalInvalidState", lambda f: libe57.IntegerNode(f, 0, 0, 2)),
        ("intensity", lambda f: libe57.FloatNode(f, 0.0, libe57.FloatPrecision.E57_DOUBLE, 0.0, 1.0)),
    ], {"sphericalRange": rng, "sphericalAzimuth": az, "sphericalElevation": el, "sphericalInvalidState": inv, "intensity": inten},
        n1, pose=pose1, limits={"intensityLimits": ("intensityMinimum", "intensityMaximum", 0.0, 1.0)})
    # Scan 2: single floats, a colour channel that is the same everywhere (0 bits), no intensity, no pose.
    n2 = 20000
    xyz = RNG.uniform(-10, 10, (n2, 3)).astype(np.float32).astype(np.float64)
    red = RNG.integers(0, 256, n2).astype(np.int64)
    add_scan(imf, data3d, [
        ("cartesianX", lambda f: libe57.FloatNode(f, 0.0, libe57.FloatPrecision.E57_SINGLE, -10.0, 10.0)),
        ("cartesianY", lambda f: libe57.FloatNode(f, 0.0, libe57.FloatPrecision.E57_SINGLE, -10.0, 10.0)),
        ("cartesianZ", lambda f: libe57.FloatNode(f, 0.0, libe57.FloatPrecision.E57_SINGLE, -10.0, 10.0)),
        ("colorRed", lambda f: libe57.IntegerNode(f, 0, 0, 255)),
        ("colorGreen", lambda f: libe57.IntegerNode(f, 128, 128, 128)),
        ("colorBlue", lambda f: libe57.IntegerNode(f, 0, 0, 255)),
    ], {"cartesianX": xyz[:, 0].copy(), "cartesianY": xyz[:, 1].copy(), "cartesianZ": xyz[:, 2].copy(),
        "colorRed": red, "colorGreen": np.full(n2, 128, dtype=np.int64), "colorBlue": red[::-1].copy()}, n2)
    imf.close()
    ok = inv == 0
    flat = rng * np.cos(el)
    local1 = np.stack([flat * np.cos(az), flat * np.sin(az), rng * np.sin(el)], axis=1)[ok]
    world1 = local1 + np.array(pose1[1])
    world = np.concatenate([world1, xyz])
    # Colour: scan 1 has none (the reader says -1), scan 2 is (red, 128, reversed red); compare over scan 2.
    colour = np.stack([red, np.full(n2, 128), red[::-1]], axis=1).astype(float)
    result = summary(world, None, colour)
    result["intensitySum"] = float(inten[ok].sum())
    result["invalid"] = int((~ok).sum())
    return result


if __name__ == "__main__":
    os.makedirs(HERE, exist_ok=True)
    for name, make in (("bits", bits), ("scans", scans)):
        expected = make()
        with open(os.path.join(HERE, name + ".json"), "w", encoding="utf-8") as f:
            json.dump(expected, f, indent=2)
        print(name, expected["points"], "points")
    sys.exit(0)
