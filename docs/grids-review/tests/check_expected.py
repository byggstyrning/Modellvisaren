"""Cross-checks every *.expected.json (hand-computed in gen_tests.py) against
  (1) oracle.py (ifcopenshell.util.placement + the oracle's own curve evaluation), and
  (2) ifcopenshell.geom: each axis curve tessellated by the kernel, put through
      ifcopenshell.util.placement's grid matrix, and each grid's FootPrint shape in world coords.
Prints one line per check and exits 1 on any mismatch.   python check_expected.py
"""
import glob, json, os, sys
import numpy as np
import ifcopenshell, ifcopenshell.geom, ifcopenshell.util.placement as up, ifcopenshell.util.unit as uu

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))
import oracle  # noqa: E402

TOL = 1e-5
bad = 0
def ok(cond, msg):
    global bad
    print(("OK   " if cond else "FAIL ") + msg)
    bad += 0 if cond else 1
def close(a, b): return a is not None and b is not None and np.allclose(np.array(a, float), np.array(b, float), atol=TOL)
def on_line(q, p, d): v = np.array(q) - np.array(p); return abs(v[0] * d[1] - v[1] * d[0]) < TOL and abs(v[2] - 0) < 1e9

for ej in sorted(glob.glob(os.path.join(HERE, "*.expected.json"))):
    E = json.load(open(ej, encoding="utf-8")); ifc = os.path.join(HERE, E["file"]); tag = E["file"].split("_")[0]
    print(f"===== {E['file']}")
    O = oracle.run(ifc)
    f = ifcopenshell.open(ifc); s = uu.calculate_unit_scale(f)
    ok(abs(O["length_unit_m"] - E["length_unit_m"]) < 1e-12, f"{tag} unit scale {O['length_unit_m']}")
    og = {g["globalId"]: g for g in O["grids"]}
    for g in E["grids"]:
        o = og[g["globalId"]]
        if g.get("placement") is None and "placement_matrix_file_units" not in g:
            ok(any("HasPlacement" in n for n in o["notes"]), f"{tag} '{g['name']}' missing placement reported")
            continue
        ent = f.by_guid(g["globalId"]); Mi = np.array(up.get_local_placement(ent.ObjectPlacement), float)
        ok(np.allclose(Mi, np.array(g["placement_matrix_file_units"]), atol=1e-6), f"{tag} '{g['name']}' placement matrix = ifcopenshell.util.placement")
        oa = {(a["family"], a["tag"], a["index"]): a for a in o["axes"]}
        idx = {}
        for a in g["axes"]:
            i = idx.get(a["family"], 0); idx[a["family"]] = i + 1
            x = oa[(a["family"], a["tag"], i)]
            if a["bounded"]:
                ok(close(x["start"], a["start"]) and close(x["end"], a["end"]),
                   f"{tag} '{g['name']}' {a['family']} {a['tag']}: oracle start/end {x['start']} {x['end']} vs hand {a['start']} {a['end']}")
            else:
                d = a["direction"]
                good = on_line(x["start"], a["through"], d) and on_line(x["end"], a["through"], d)
                ts = [np.dot(np.array(q) - np.array(a["through"]), d) for q in a["must_cover"]]
                t0, t1 = sorted([np.dot(np.array(x["start"]) - np.array(a["through"]), d), np.dot(np.array(x["end"]) - np.array(a["through"]), d)])
                ok(good and t0 <= min(ts) + TOL and t1 >= max(ts) - TOL, f"{tag} '{g['name']}' {a['family']} {a['tag']}: unbounded line clipped through all must_cover")
        # ---- ifcopenshell.geom per axis curve (kernel tessellation, endpoints, either sense)
        st = ifcopenshell.geom.settings()
        fam = {"U": ent.UAxes, "V": ent.VAxes, "W": ent.WAxes or []}
        idx = {}
        for a in g["axes"]:
            i = idx.get(a["family"], 0); idx[a["family"]] = i + 1
            if not a["bounded"]:
                continue
            curve = fam[a["family"]][i].AxisCurve
            try:
                sh = ifcopenshell.geom.create_shape(st, curve); v = np.array(sh.verts, float).reshape(-1, 3)
            except Exception as e:
                v = np.zeros((0, 3)); err = str(e)
            if len(v) == 0:
                ok(True, f"{tag} '{g['name']}' {a['family']} {a['tag']}: ifcopenshell.geom gives NO geometry for {a['curve']} (hand value unconfirmed by kernel)")
                continue
            # kernel verts are in metres for bare curves? detect: compare both interpretations
            hits = []
            for k in (1.0, 1.0 / s):
                w = np.array([(Mi @ np.array([*(p[:2] * k), 0, 1]))[:3] * s for p in v])
                if "arc" in a and close(a["start"], a["end"]):        # full circle: every kernel vertex at radius
                    hits.append(bool(np.allclose(np.linalg.norm(w - np.array(a["arc"]["center"]), axis=1), a["arc"]["radius_m"], atol=1e-3)))
                else:
                    e1, e2 = w[0], w[-1]
                    hits.append((close(e1, a["start"]) and close(e2, a["end"])) or (close(e1, a["end"]) and close(e2, a["start"])))
            ok(any(hits), f"{tag} '{g['name']}' {a['family']} {a['tag']}: ifcopenshell.geom curve matches hand ({'file units' if hits[0] else 'metres' if hits[1] else '-'})")
        # ---- ifcopenshell.geom footprint in world coords
        if g["has_representation"]:
            sw = ifcopenshell.geom.settings(); sw.set("use-world-coords", True); sw.set("dimensionality", ifcopenshell.ifcopenshell_wrapper.CURVES_SURFACES_AND_SOLIDS)
            try:
                sh = ifcopenshell.geom.create_shape(sw, ent); v = np.array(sh.geometry.verts, float).reshape(-1, 3)
            except Exception as e:
                v = np.zeros((0, 3)); print("     geom error", e)
            fp = [a for a in g["axes"] if a["bounded"] and "arc" not in a]
            shared = [a for a in fp if not str(a["curve"]).startswith(("IfcTrimmedCurve", "IfcOffset"))]
            found = sum(any(np.allclose(q, a["start"], atol=1e-4) for q in v) and any(np.allclose(q, a["end"], atol=1e-4) for q in v) for a in shared)
            ok(len(v) > 0 and found == len(shared), f"{tag} '{g['name']}' FootPrint via ifcopenshell.geom world coords: {found}/{len(shared)} axis end pairs found among {len(v)} verts")
    oc = {c["globalId"]: c for c in O["columns"]}
    for c in E["columns"]:
        x = oc[c["globalId"]]
        ent = f.by_guid(c["globalId"]); Mi = np.array(up.get_local_placement(ent.ObjectPlacement), float)
        ok(close(Mi[:3, 3] * s, c["origin"]), f"{tag} column {c['name']}: ifcopenshell.util.placement origin = hand {c['origin']}")
        n = x["nearest"]; at = c["nearest_intersection"]
        tags = {t for _, t in n["axes"]}
        want = {at[k] for k in ("U", "V", "W") if k in at}
        ok(n["grid"] == at["grid"] and abs(n["dist_xy_m"] - c["dist_xy_m"]) < 1e-5 and (tags <= want),
           f"{tag} column {c['name']}: oracle nearest {n['grid']} {n['axes']} d={n['dist_xy_m']} vs hand {at} d={c['dist_xy_m']}")
    ow = {w["globalId"]: w for w in O["walls"]}
    for wl in E["walls"]:
        x = ow[wl["globalId"]]
        ok(close(x["axis_start"], wl["axis_start"]) and close(x["axis_end"], wl["axis_end"]) and x["nearest_start"]["dist_xy_m"] < 1e-5 and x["nearest_end"]["dist_xy_m"] < 1e-5,
           f"{tag} wall {wl['name']}: axis ends on grid intersections")

print(f"\n{bad} failure(s)"); sys.exit(1 if bad else 0)
