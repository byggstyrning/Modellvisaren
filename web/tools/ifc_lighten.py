"""Makes a lighter copy of an IFC for a tablet: every faceted face set (IfcClosedShell, IfcOpenShell,
IfcConnectedFaceSet) with more than MIN_FACES faces is decimated to RATIO of its faces with
quadric simplification. Everything else - elements, GUIDs, properties, placements, other geometry -
is copied byte for byte. The replaced faces, bounds and loops are dropped; points are kept unless
nothing else uses them.

    python ifc_lighten.py in.ifc out.ifc [--min 500] [--ratio 0.2]

Streams the file in passes, so a 1.3 GB IFC needs a few GB of memory, not ten.
"""
import argparse
import re
import sys
import time

import numpy as np
import fast_simplification
import mapbox_earcut

LINE = re.compile(rb"^#(\d+)\s*=\s*([A-Z0-9]+)\((.*)\);\s*$", re.S)
REF = re.compile(rb"#(\d+)")
SETS = (b"IFCCLOSEDSHELL", b"IFCOPENSHELL", b"IFCCONNECTEDFACESET")


def entities(path, wanted):
    """Yields (id, class, body) for lines whose class is in `wanted`."""
    with open(path, "rb") as f:
        for raw in f:
            if not raw.startswith(b"#"):
                continue
            eq = raw.find(b"=")
            paren = raw.find(b"(", eq)
            cls = raw[eq + 1:paren].strip()
            if cls not in wanted:
                continue
            m = LINE.match(raw.strip())
            if m:
                yield int(m.group(1)), cls, m.group(3)


def triangulate(rings, verts):
    """Triangles (index triples) for a planar face: its outer ring and any holes. A triangle is a
    triangle; a convex quad or anything with holes goes through earcut in the face's own plane."""
    outer = rings[0]
    if len(rings) == 1 and len(outer) <= 4:
        out = []
        for k in range(1, len(outer) - 1):
            t = (outer[0], outer[k], outer[k + 1])
            if len(set(t)) == 3:
                out.append(t)
        return out
    pts = np.asarray([verts[i] for r in rings for i in r], dtype=np.float64)
    o = np.asarray([verts[i] for i in outer], dtype=np.float64)
    n = np.zeros(3)
    for k in range(len(o)):  # Newell's normal
        a, b = o[k], o[(k + 1) % len(o)]
        n += ((a[1] - b[1]) * (a[2] + b[2]), (a[2] - b[2]) * (a[0] + b[0]), (a[0] - b[0]) * (a[1] + b[1]))
    drop = int(np.argmax(np.abs(n)))
    keep = [i for i in range(3) if i != drop]
    flat = pts[:, keep]
    ends = np.cumsum([len(r) for r in rings]).astype(np.uint32)
    idx = mapbox_earcut.triangulate_float64(flat, ends)
    allids = [i for r in rings for i in r]
    out = []
    for k in range(0, len(idx), 3):
        a, b, c = allids[idx[k]], allids[idx[k + 1]], allids[idx[k + 2]]
        if len({a, b, c}) < 3:
            continue
        # Keep the face's winding: each triangle's normal must agree with the face's.
        va, vb, vc = (np.asarray(verts[i]) for i in (a, b, c))
        if np.dot(np.cross(vb - va, vc - va), n) < 0:
            b, c = c, b
        out.append((a, b, c))
    return out


def real(x):
    s = repr(float(x))
    if "e" in s or "E" in s:
        mant, exp = s.lower().split("e")
        if "." not in mant:
            mant += "."
        return f"{mant}E{exp}"
    return s if "." in s else s + "."


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("src")
    ap.add_argument("dst")
    ap.add_argument("--min", type=int, default=500)
    ap.add_argument("--ratio", type=float, default=0.2)
    a = ap.parse_args()
    t0 = time.time()
    log = lambda *m: print(f"[{time.time() - t0:6.0f} s]", *m, flush=True)

    # 1. The face sets to lighten, and the highest id in the file.
    targets = {}
    max_id = 0
    with open(a.src, "rb") as f:
        for raw in f:
            if raw.startswith(b"#"):
                eq = raw.find(b"=")
                max_id = max(max_id, int(raw[1:eq]))
    for i, cls, body in entities(a.src, set(SETS)):
        faces = [int(x) for x in REF.findall(body)]
        if len(faces) > a.min:
            targets[i] = (cls, faces)
    face_owner = {f: t for t, (_, fs) in targets.items() for f in fs}
    log(f"{len(targets)} face sets over {a.min} faces, {len(face_owner):,} faces; max id {max_id}")

    # 2. Faces -> bounds. A face with an inner bound (a hole) keeps its whole set as it is.
    face_bounds = {}
    for i, cls, body in entities(a.src, {b"IFCFACE"}):
        if i in face_owner:
            face_bounds[i] = [int(x) for x in REF.findall(body)]
    bound_info = {}
    needed_bounds = {b for bs in face_bounds.values() for b in bs}
    holes = set()
    for i, cls, body in entities(a.src, {b"IFCFACEOUTERBOUND", b"IFCFACEBOUND"}):
        if i in needed_bounds:
            loop = int(REF.search(body).group(1))
            bound_info[i] = (loop, body.rstrip().endswith(b".T."), cls == b"IFCFACEOUTERBOUND")
    for f, bs in face_bounds.items():
        if not any(bound_info[b][2] for b in bs) and len(bs) > 1:
            holes.add(face_owner[f])  # several bounds, none marked outer: ambiguous, keep the set
    for t in holes:
        del targets[t]
    face_owner = {f: t for t, (_, fs) in targets.items() for f in fs}
    log(f"{len(holes)} sets kept (no outer bound); lightening {len(targets)} sets")

    # 3. Loops -> points; points used by other loops are kept.
    needed_loops = {bound_info[b][0] for f in face_owner for b in face_bounds[f]}
    loop_points = {}
    shared = set()
    for i, cls, body in entities(a.src, {b"IFCPOLYLOOP"}):
        pts = [int(x) for x in REF.findall(body)]
        if i in needed_loops:
            loop_points[i] = pts
        else:
            shared.update(pts)
    needed_points = {p for ps in loop_points.values() for p in ps}
    coords = {}
    for i, cls, body in entities(a.src, {b"IFCCARTESIANPOINT"}):
        if i in needed_points:
            coords[i] = tuple(float(v) for v in re.findall(rb"[-+0-9.Ee]+", body))
    log(f"{len(loop_points):,} loops, {len(coords):,} points read")

    # 4. Decimate each set; new entities get ids after max_id.
    next_id = max_id + 1
    out_lines = []
    new_set_line = {}
    before = after = 0
    for t, (cls, faces) in targets.items():
        index = {}
        verts = []
        tris = []
        for f in faces:
            bounds = face_bounds[f]
            # The outer ring first (a single bound counts as outer), holes after it.
            bounds = sorted(bounds, key=lambda b: not bound_info[b][2]) if len(bounds) > 1 else bounds
            rings = []
            for b in bounds:
                loop, same, _ = bound_info[b]
                ring = loop_points[loop] if same else loop_points[loop][::-1]
                ids = []
                for p in ring:
                    key = coords[p]
                    if key not in index:
                        index[key] = len(verts)
                        verts.append(key)
                    ids.append(index[key])
                rings.append(ids)
            tris.extend(triangulate(rings, verts))
        if len(tris) < 4:
            new_set_line[t] = None
            continue
        v = np.asarray(verts, dtype=np.float64)
        tr = np.asarray(tris, dtype=np.int64)
        try:
            nv, nt = fast_simplification.simplify(v, tr, target_reduction=1 - a.ratio)
        except Exception as e:  # leave a set the simplifier cannot take
            log(f"#{t}: kept ({e})")
            new_set_line[t] = None
            continue
        before += len(faces)
        after += len(nt)
        pid = []
        for x, y, z in nv:
            out_lines.append(f"#{next_id}=IFCCARTESIANPOINT(({real(x)},{real(y)},{real(z)}));\n".encode())
            pid.append(next_id)
            next_id += 1
        new_faces = []
        for p0, p1, p2 in nt:
            loop, bound, face = next_id, next_id + 1, next_id + 2
            next_id += 3
            out_lines.append(f"#{loop}=IFCPOLYLOOP((#{pid[p0]},#{pid[p1]},#{pid[p2]}));\n".encode())
            out_lines.append(f"#{bound}=IFCFACEOUTERBOUND(#{loop},.T.);\n".encode())
            out_lines.append(f"#{face}=IFCFACE((#{bound}));\n".encode())
            new_faces.append(f"#{face}")
        new_set_line[t] = f"#{t}={cls.decode()}(({','.join(new_faces)}));\n".encode()
    log(f"faces {before:,} -> {after:,} in the lightened sets")

    # 5. Write: lightened sets replaced, their old faces/bounds/loops and unshared points dropped.
    drop = set()
    for t, line in new_set_line.items():
        if line is None:
            continue
        for f in targets[t][1]:
            drop.add(f)
            for b in face_bounds[f]:
                drop.add(b)
                loop = bound_info[b][0]
                drop.add(loop)
                drop.update(p for p in loop_points[loop] if p not in shared)
    written = 0
    with open(a.src, "rb") as src, open(a.dst, "wb") as dst:
        in_data = False
        for raw in src:
            if raw.startswith(b"#"):
                eq = raw.find(b"=")
                i = int(raw[1:eq])
                if i in drop:
                    continue
                if new_set_line.get(i):
                    dst.write(new_set_line[i])
                    continue
            elif raw.strip() == b"DATA;":
                in_data = True
            elif in_data and raw.strip() == b"ENDSEC;":
                dst.writelines(out_lines)
                written += len(out_lines)
                in_data = False
            dst.write(raw)
    log(f"wrote {a.dst}: {written:,} new lines, {len(drop):,} dropped")


if __name__ == "__main__":
    sys.exit(main())
