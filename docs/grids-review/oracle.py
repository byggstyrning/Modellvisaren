"""Grid oracle: where every IfcGridAxis of an IFC lies in world metres, and how far every column
(and wall axis end) is from the nearest grid intersection.

A second tool next to the builder's reader: placements come from ifcopenshell.util.placement, units
from ifcopenshell.util.unit, curves are evaluated here from the schema definitions (no geometry kernel,
so it does not hit the ifcopenshell.geom crash on mapped columns).

    python oracle.py model.ifc [--wcs] [--out result.json] [--max-columns N]

Frame: the IfcLocalPlacement chain applied, in metres. --wcs also applies the context's
WorldCoordinateSystem (most viewers, and ifcopenshell.geom, do not). IfcMapConversion and TrueNorth
are never applied; they are reported.
"""
import argparse, json, math, sys
import numpy as np
import ifcopenshell
import ifcopenshell.util.placement as uplace
import ifcopenshell.util.unit as uunit

ARC_STEPS_PER_RAD = 12  # sampling density for arcs


# ------------------------------------------------------------------------------- units / frames
def plane_angle_to_rad(f):
    """Factor from the file's plane angle unit to radians (1.0 if radians or not given)."""
    for ua in f.by_type("IfcUnitAssignment"):
        for u in ua.Units:
            if getattr(u, "UnitType", None) == "PLANEANGLEUNIT":
                if u.is_a("IfcSIUnit"):
                    return 1.0
                if u.is_a("IfcConversionBasedUnit"):
                    return float(u.ConversionFactor.ValueComponent.wrappedValue)
    return 1.0


def axis2placement_matrix(p):
    if p is None:
        return np.eye(4)
    if p.is_a("IfcAxis2Placement2D"):
        loc = list(p.Location.Coordinates) + [0.0]
        x = np.array(list(p.RefDirection.DirectionRatios)[:2] if p.RefDirection else [1.0, 0.0], float)
        x /= np.linalg.norm(x)
        m = np.eye(4); m[0:2, 0] = x; m[0:2, 1] = [-x[1], x[0]]; m[0:3, 3] = loc[:3]
        return m
    loc = np.array(p.Location.Coordinates, float)
    z = np.array(p.Axis.DirectionRatios if p.Axis else (0, 0, 1), float); z /= np.linalg.norm(z)
    x = np.array(p.RefDirection.DirectionRatios if p.RefDirection else (1, 0, 0), float)
    x = x - x.dot(z) * z; x /= np.linalg.norm(x); y = np.cross(z, x)
    m = np.eye(4); m[0:3, 0] = x; m[0:3, 1] = y; m[0:3, 2] = z; m[0:3, 3] = loc
    return m


def placement_matrix(pl, notes):
    """4x4 in file units; identity (with a note) when absent or not computable."""
    if pl is None:
        notes.append("no ObjectPlacement (IFC rule HasPlacement/WR41 violated); identity used")
        return np.eye(4)
    if pl.is_a("IfcGridPlacement"):
        notes.append("IfcGridPlacement not evaluated by the oracle; identity used")
        return np.eye(4)
    try:
        return np.array(uplace.get_local_placement(pl), float)
    except Exception as e:  # pragma: no cover
        notes.append(f"placement failed ({e}); identity used")
        return np.eye(4)


def context_wcs(f):
    for c in f.by_type("IfcGeometricRepresentationContext"):
        if c.is_a("IfcGeometricRepresentationSubContext"):
            continue
        if c.ContextType == "Model" or c.CoordinateSpaceDimension == 3:
            return c
    return None


# ------------------------------------------------------------------------------- curves (2D, file units)
class Unbounded(Exception):
    def __init__(self, p, d):
        self.p, self.d = p, d


def arc_points(center_m, r, t0, t1, ccw=True):
    """Points on a circle given in its own 2D placement matrix, from angle t0 to t1 (radians)."""
    if ccw:
        while t1 <= t0 + 1e-12: t1 += 2 * math.pi
    else:
        while t1 >= t0 - 1e-12: t1 -= 2 * math.pi
    n = max(4, int(abs(t1 - t0) * ARC_STEPS_PER_RAD))
    out = []
    for i in range(n + 1):
        t = t0 + (t1 - t0) * i / n
        out.append((center_m @ np.array([r * math.cos(t), r * math.sin(t), 0, 1]))[:2])
    return [np.array(p) for p in out]


def conic_matrix(c):
    return axis2placement_matrix(c.Position)


def line_param_point(line, t):
    p = np.array(line.Pnt.Coordinates[:2], float)
    d = np.array(line.Dir.Orientation.DirectionRatios[:2], float); d /= np.linalg.norm(d)
    return p + t * float(line.Dir.Magnitude) * d


def trim_value(trims, prefer):
    pt = next((t for t in trims if hasattr(t, "is_a") and t.is_a("IfcCartesianPoint")), None)
    par = next((t for t in trims if not (hasattr(t, "is_a") and t.is_a("IfcCartesianPoint"))), None)
    if par is not None and hasattr(par, "wrappedValue"):
        par = float(par.wrappedValue)
    if prefer == "CARTESIAN" and pt is not None:
        return ("pt", np.array(pt.Coordinates[:2], float))
    if par is not None:
        return ("par", par)
    return ("pt", np.array(pt.Coordinates[:2], float))


def eval_curve(c, ang):
    """Returns a list of 2D points (file units) in the curve's own sense. Raises Unbounded for IfcLine."""
    t = c.is_a()
    if t == "IfcPolyline":
        return [np.array(p.Coordinates[:2], float) for p in c.Points]
    if t == "IfcIndexedPolyCurve":
        pts = [np.array(p[:2], float) for p in c.Points.CoordList]
        if not c.Segments:
            return pts
        out = []
        for s in c.Segments:
            idx = [i - 1 for i in s.wrappedValue]
            if s.is_a("IfcArcIndex"):
                seg = three_point_arc(pts[idx[0]], pts[idx[1]], pts[idx[2]])
            else:
                seg = [pts[i] for i in idx]
            out.extend(seg if not out else seg[1:])
        return out
    if t == "IfcLine":
        p = np.array(c.Pnt.Coordinates[:2], float)
        d = np.array(c.Dir.Orientation.DirectionRatios[:2], float)
        raise Unbounded(p, d / np.linalg.norm(d))
    if t == "IfcCircle":
        return arc_points(conic_matrix(c), float(c.Radius), 0.0, 2 * math.pi)
    if t == "IfcEllipse":
        m = conic_matrix(c); a, b = float(c.SemiAxis1), float(c.SemiAxis2)
        return [(m @ np.array([a * math.cos(u), b * math.sin(u), 0, 1]))[:2] for u in np.linspace(0, 2 * math.pi, 73)]
    if t == "IfcTrimmedCurve":
        b = c.BasisCurve
        k1, v1 = trim_value(c.Trim1, c.MasterRepresentation)
        k2, v2 = trim_value(c.Trim2, c.MasterRepresentation)
        if b.is_a("IfcLine"):
            p1 = v1 if k1 == "pt" else line_param_point(b, v1)
            p2 = v2 if k2 == "pt" else line_param_point(b, v2)
            return [p1, p2]          # a segment from Trim1 to Trim2 whatever the sense
        if b.is_a("IfcCircle"):
            m = conic_matrix(b); inv = np.linalg.inv(m)
            def ang_of(k, v):
                if k == "par":
                    return v * ang
                q = inv @ np.array([v[0], v[1], 0, 1]); return math.atan2(q[1], q[0])
            return arc_points(m, float(b.Radius), ang_of(k1, v1), ang_of(k2, v2), ccw=bool(c.SenseAgreement))
        pts = eval_curve(b, ang)     # bounded basis (polyline...) trimmed: keep whole basis, noted
        return pts
    if t == "IfcOffsetCurve2D":
        base = eval_curve(c.BasisCurve, ang)
        return offset_polyline(base, float(c.Distance))
    if t in ("IfcCompositeCurve", "IfcCompositeCurveOnSurface"):
        out = []
        for s in c.Segments:
            seg = eval_curve(s.ParentCurve, ang)
            if not s.SameSense:
                seg = list(reversed(seg))
            out.extend(seg if not out else seg[1:])
        return out
    raise NotImplementedError(t)


def three_point_arc(a, b, c):
    ax, ay = a; bx, by = b; cx, cy = c
    d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
    if abs(d) < 1e-12:
        return [a, c]
    ux = ((ax**2 + ay**2) * (by - cy) + (bx**2 + by**2) * (cy - ay) + (cx**2 + cy**2) * (ay - by)) / d
    uy = ((ax**2 + ay**2) * (cx - bx) + (bx**2 + by**2) * (ax - cx) + (cx**2 + cy**2) * (bx - ax)) / d
    r = math.hypot(ax - ux, ay - uy)
    t0, t1 = math.atan2(ay - uy, ax - ux), math.atan2(cy - uy, cx - ux)
    ccw = ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) > 0
    m = np.eye(4); m[0, 3], m[1, 3] = ux, uy
    return arc_points(m, r, t0, t1, ccw)


def offset_polyline(pts, d):
    """Positive distance = left of the tangent (anticlockwise 90 deg), per ISO 10303-42 / IFC."""
    out = []
    for i, p in enumerate(pts):
        ns = []
        if i > 0: ns.append(pts[i] - pts[i - 1])
        if i < len(pts) - 1: ns.append(pts[i + 1] - pts[i])
        t = sum(v / np.linalg.norm(v) for v in ns); t /= np.linalg.norm(t)
        out.append(p + d * np.array([-t[1], t[0]]))
    return out


# ------------------------------------------------------------------------------- intersections (2D)
def seg_intersections(P, Q):
    hits = []
    for i in range(len(P) - 1):
        a, b = P[i], P[i + 1]
        for j in range(len(Q) - 1):
            c, d = Q[j], Q[j + 1]
            r, s = b - a, d - c
            den = r[0] * s[1] - r[1] * s[0]
            if abs(den) < 1e-12:
                continue
            u = ((c - a)[0] * s[1] - (c - a)[1] * s[0]) / den
            v = ((c - a)[0] * r[1] - (c - a)[1] * r[0]) / den
            if -1e-9 <= u <= 1 + 1e-9 and -1e-9 <= v <= 1 + 1e-9:
                hits.append(a + u * r)
    # de-duplicate (polyline vertices shared by two segments)
    out = []
    for h in hits:
        if all(np.linalg.norm(h - o) > 1e-6 for o in out):
            out.append(h)
    return out


def line_hits_param(p, d, Q):
    """Parameters t along the line p + t d where it crosses polyline Q."""
    ts = []
    for j in range(len(Q) - 1):
        c, e = Q[j], Q[j + 1]; s = e - c
        den = d[0] * s[1] - d[1] * s[0]
        if abs(den) < 1e-12:
            continue
        t = ((c - p)[0] * s[1] - (c - p)[1] * s[0]) / den
        v = ((c - p)[0] * d[1] - (c - p)[1] * d[0]) / den
        if -1e-9 <= v <= 1 + 1e-9:
            ts.append(t)
    return ts


# ------------------------------------------------------------------------------- main work
def read_grids(f, scale, ang, W):
    grids = []
    for g in f.by_type("IfcGrid"):
        notes = []
        M = W @ placement_matrix(g.ObjectPlacement, notes)
        fam = [("U", g.UAxes or []), ("V", g.VAxes or []), ("W", g.WAxes or [])]
        axes = []
        for family, lst in fam:
            for i, a in enumerate(lst):
                rec = {"family": family, "index": i, "tag": a.AxisTag, "curve": a.AxisCurve.is_a(), "sameSense": bool(a.SameSense), "id": a.id()}
                try:
                    pts = eval_curve(a.AxisCurve, ang)
                    if not a.SameSense:
                        pts = list(reversed(pts))
                    rec["pts2d"] = pts
                except Unbounded as u:
                    d = u.d if a.SameSense else -u.d
                    rec["line"] = (u.p, d)
                except NotImplementedError as e:
                    rec["error"] = f"curve type {e} not evaluated"
                axes.append(rec)
        # clip unbounded lines to the other families' axes
        for a in axes:
            if "line" not in a:
                continue
            p, d = a["line"]; ts = []
            for b in axes:
                if b["family"] != a["family"] and "pts2d" in b:
                    ts += line_hits_param(p, d, b["pts2d"])
            if ts:
                lo, hi = min(ts), max(ts); m = max(0.1 * (hi - lo), 1.0 / scale)
                a["pts2d"] = [p + (lo - m) * d, p + (hi + m) * d]
                a["clipped"] = "to the other families' axes, +10% (min 1 m) each side"
            else:
                a["pts2d"] = [p - 10.0 / scale * d, p + 10.0 / scale * d]
                a["clipped"] = "no crossing axis: +-10 m around Pnt"
        # intersections between different families (grid plane)
        inter = []
        for i, a in enumerate(axes):
            for b in axes[i + 1:]:
                if a["family"] == b["family"] or "pts2d" not in a or "pts2d" not in b:
                    continue
                for h in seg_intersections(a["pts2d"], b["pts2d"]):
                    inter.append({"axes": [(a["family"], a["tag"]), (b["family"], b["tag"])], "p2d": h})
        to_w = lambda p2: (M @ np.array([p2[0], p2[1], 0.0, 1.0]))[:3] * scale
        out_axes = []
        for a in axes:
            r = {k: a[k] for k in ("family", "index", "tag", "curve", "sameSense")}
            if "error" in a:
                r["error"] = a["error"]
            else:
                w = [to_w(p) for p in a["pts2d"]]
                r["start"] = rnd(w[0]); r["end"] = rnd(w[-1])
                if len(w) > 2: r["points"] = [rnd(p) for p in w]
                if "clipped" in a: r["unbounded"] = True; r["clipped"] = a["clipped"]
            out_axes.append(r)
        rep = None
        if g.Representation:
            reps = []
            axis_curve_ids = {a.AxisCurve.id() for _, lst in fam for a in lst}
            for sr in g.Representation.Representations:
                items = []
                for it in sr.Items:
                    elems = getattr(it, "Elements", None) or [it]
                    items += list(elems)
                curves = [e for e in items if e.is_a("IfcCurve")]
                reps.append({"identifier": sr.RepresentationIdentifier, "type": sr.RepresentationType,
                             "curves": len(curves), "texts": sum(1 for e in items if e.is_a("IfcTextLiteral")),
                             "curves_shared_with_axes": sum(1 for e in curves if e.id() in axis_curve_ids)})
            rep = reps
        cont = [r.RelatingStructure for r in getattr(g, "ContainedInStructure", []) or []]
        grids.append({"globalId": g.GlobalId, "name": g.Name, "predefinedType": getattr(g, "PredefinedType", None),
                      "container": f"{cont[0].is_a()} '{cont[0].Name}'" if cont else None,
                      "placement_origin": rnd(M[:3, 3] * scale), "plane_normal": rnd(M[:3, 2]),
                      "representation": rep, "notes": notes, "axes": out_axes,
                      "intersections": [{"axes": [list(x) for x in it["axes"]], "p": rnd(to_w(it["p2d"]))} for it in inter]})
    return grids


def nearest(p, grids):
    best = None
    for g in grids:
        for it in g["intersections"]:
            q = np.array(it["p"])
            dxy = float(np.hypot(*(p[:2] - q[:2])))
            if best is None or dxy < best["dist_xy_m"]:
                best = {"grid": g["name"], "axes": it["axes"], "point": it["p"], "dist_xy_m": round(dxy, 6), "dz_m": round(float(p[2] - q[2]), 6)}
    return best


def nearest_axis(p, grids):
    """Plan distance from p to the nearest drawn axis segment (any grid)."""
    best = None
    for g in grids:
        for a in g["axes"]:
            pts = a.get("points") or ([a["start"], a["end"]] if "start" in a else [])
            for i in range(len(pts) - 1):
                A, B = np.array(pts[i][:2]), np.array(pts[i + 1][:2]); v = B - A
                t = 0.0 if not v.any() else max(0.0, min(1.0, float(np.dot(p[:2] - A, v) / np.dot(v, v))))
                dd = float(np.linalg.norm(p[:2] - (A + t * v)))
                if best is None or dd < best["dist_xy_m"]:
                    best = {"grid": g["name"], "family": a["family"], "tag": a["tag"], "dist_xy_m": round(dd, 6)}
    return best


def wall_axis(wall):
    rep = wall.Representation
    if not rep:
        return None
    for sr in rep.Representations:
        if sr.RepresentationIdentifier == "Axis" and sr.Items:
            try:
                pts = eval_curve(sr.Items[0], 1.0)
                return pts[0], pts[-1]
            except Exception:
                return None
    return None


def run(path, use_wcs=False, max_columns=None):
    f = ifcopenshell.open(path)
    scale = uunit.calculate_unit_scale(f)
    ang = plane_angle_to_rad(f)
    ctx = context_wcs(f)
    Wm = axis2placement_matrix(ctx.WorldCoordinateSystem) if ctx else np.eye(4)
    W = Wm if use_wcs else np.eye(4)
    grids = read_grids(f, scale, ang, W)
    res = {"file": path, "schema": f.schema, "length_unit_m": scale, "plane_angle_unit_rad": ang,
           "frame": "placement chain, metres" + (", context WCS applied" if use_wcs else ", context WCS NOT applied"),
           "context_wcs_origin_m": rnd(Wm[:3, 3] * scale), "context_wcs_x": rnd(Wm[:3, 0]),
           "true_north": list(ctx.TrueNorth.DirectionRatios) if ctx is not None and ctx.TrueNorth else None,
           "map_conversion": None, "grids": grids, "columns": [], "walls": []}
    if f.schema != "IFC2X3":
        for mc in f.by_type("IfcMapConversion"):
            res["map_conversion"] = {k: getattr(mc, k) for k in ("Eastings", "Northings", "OrthogonalHeight", "XAxisAbscissa", "XAxisOrdinate", "Scale")}
    cols = f.by_type("IfcColumn")
    for c in cols[:max_columns] if max_columns else cols:
        notes = []
        M = W @ placement_matrix(c.ObjectPlacement, notes)
        p = M[:3, 3] * scale
        res["columns"].append({"globalId": c.GlobalId, "name": c.Name, "origin": rnd(p), "nearest": nearest(p, grids), "nearest_axis": nearest_axis(p, grids), **({"notes": notes} if notes else {})})
    for wl in f.by_type("IfcWall"):
        ax = wall_axis(wl)
        if not ax:
            continue
        M = W @ placement_matrix(wl.ObjectPlacement, [])
        ends = [(M @ np.array([q[0], q[1], 0, 1]))[:3] * scale for q in ax]
        res["walls"].append({"globalId": wl.GlobalId, "name": wl.Name, "axis_start": rnd(ends[0]), "axis_end": rnd(ends[1]),
                             "nearest_start": nearest(ends[0], grids), "nearest_end": nearest(ends[1], grids),
                             "start_to_axis": nearest_axis(ends[0], grids), "end_to_axis": nearest_axis(ends[1], grids)})
    d = [c["nearest"]["dist_xy_m"] for c in res["columns"] if c["nearest"]]
    res["summary"] = {"grids": len(grids), "axes": sum(len(g["axes"]) for g in grids), "columns": len(res["columns"]),
                      "column_dist_xy_m": {"min": min(d), "median": float(np.median(d)), "max": max(d),
                                           "within_0.01": sum(x <= 0.01 for x in d), "within_0.10": sum(x <= 0.10 for x in d)} if d else None,
                      "walls_with_axis": len(res["walls"])}
    wa = [min(w["start_to_axis"]["dist_xy_m"], w["end_to_axis"]["dist_xy_m"]) for w in res["walls"] if w["start_to_axis"]]
    if wa:
        res["summary"]["wall_end_to_nearest_axis_m"] = {"median": float(np.median(wa)), "within_0.01": sum(x <= 0.01 for x in wa),
                                                       "within_0.10": sum(x <= 0.10 for x in wa), "of": len(wa)}
    return res


def rnd(p):
    return [round(float(c), 6) for c in p]


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("ifc"); ap.add_argument("--wcs", action="store_true"); ap.add_argument("--out")
    ap.add_argument("--max-columns", type=int)
    a = ap.parse_args()
    r = run(a.ifc, a.wcs, a.max_columns)
    s = json.dumps(r, indent=1, ensure_ascii=False, default=str)
    if a.out:
        open(a.out, "w", encoding="utf-8").write(s); print(json.dumps(r["summary"], ensure_ascii=False))
    else:
        sys.stdout.write(s + "\n")
