"""Builder's reader (viewer/tools/grids.mjs) against the reviewer's expected files / oracle.

    python compare_reader.py <viewer dir> <ifc> [<expected.json>]

Without an expected file the oracle (oracle.py) is the reference. Prints per grid: axes matched,
missing, extra, largest end-point deviation, largest curve deviation, and the refused list.
"""
import json, subprocess, sys, os
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import oracle  # noqa: E402

viewer, ifc = sys.argv[1], sys.argv[2]
exp_path = sys.argv[3] if len(sys.argv) > 3 else None
mine = json.loads(subprocess.run(["node", "--max-old-space-size=8192", "tools/grids.mjs", ifc], cwd=viewer,
                                 capture_output=True, text=True, encoding="utf-8", check=True).stdout)
if exp_path:
    E = json.load(open(exp_path, encoding="utf-8"))
    ref = {g["globalId"]: g for g in E["grids"]}
    def ref_axes(g):
        out = []
        for a in g.get("axes", []):
            pts = a.get("points") or ([a["start"], a["end"]] if "start" in a else None)
            out.append({"family": a["family"], "tag": a.get("tag"), "pts": pts, "unbounded": not a.get("bounded", True),
                        "cover": a.get("must_cover"), "noplace": g.get("placement", 1) is None and "placement_matrix_file_units" not in g})
        return out
else:
    O = oracle.run(ifc)
    ref = {g["globalId"]: g for g in O["grids"]}
    def ref_axes(g):
        return [{"family": a["family"], "tag": a["tag"], "pts": a.get("points") or [a["start"], a["end"]],
                 "unbounded": a.get("unbounded", False), "cover": None, "noplace": False} for a in g["axes"] if "start" in a]

def seg_dist(p, pts):
    p = np.array(p); best = 1e18
    for a, b in zip(pts[:-1], pts[1:]):
        a, b = np.array(a), np.array(b); v = b - a; L = v.dot(v)
        t = 0 if L == 0 else max(0, min(1, (p - a).dot(v) / L)); best = min(best, np.linalg.norm(p - (a + t * v)))
    return best

worst_end = worst_curve = 0.0; missing = extra = 0
mg = {g["guid"]: g for g in mine["grids"]}
for guid, g in ref.items():
    ra = ref_axes(g)
    if guid not in mg:
        noplace = all(a["noplace"] for a in ra) if ra else False
        refused = [r for r in mine["refused"] if r.get("name") == g.get("name")]
        print(f"  grid {g.get('name')!r}: NOT DRAWN; refused: {[r['reason'] for r in refused]}  ({'expected: no placement' if noplace else 'MISSING'})")
        if not noplace:
            missing += len(ra)
        continue
    ma = list(mg[guid]["axes"]); n_ok = 0
    for a in ra:
        cand = [x for x in ma if x["list"] == a["family"] and (x["tag"] or None) == (a["tag"] or None)]
        if not cand:
            missing += 1; print(f"  MISSING {g.get('name')} {a['family']} {a['tag']}"); continue
        x = cand[0]; ma.remove(x); n_ok += 1
        if a["unbounded"]:
            if a["cover"]:
                d = max(seg_dist(p, x["points"]) for p in a["cover"]); worst_curve = max(worst_curve, d)
            continue
        de = max(np.linalg.norm(np.array(x["points"][0]) - np.array(a["pts"][0])), np.linalg.norm(np.array(x["points"][-1]) - np.array(a["pts"][-1])))
        dc = max(seg_dist(p, x["points"]) for p in a["pts"])
        worst_end = max(worst_end, de); worst_curve = max(worst_curve, dc)
        if de > 1e-4 or dc > 1e-3:
            print(f"  DEVIATION {g.get('name')} {a['family']} {a['tag']}: ends {de:.6f} m, curve {dc:.6f} m")
    extra += len(ma)
    for x in ma:
        print(f"  EXTRA {g.get('name')} {x['list']} {x['tag']}")
    print(f"  grid {g.get('name')!r}: {n_ok}/{len(ra)} axes matched, elevation {mg[guid]['elevation']}")
print(f"  refused: {[(r.get('tag') or r.get('name'), r['reason']) for r in mine['refused']]}")
print(f"RESULT {os.path.basename(ifc)}: missing {missing}, extra {extra}, worst end {worst_end:.2e} m, worst curve {worst_curve:.2e} m")
