"""Writes the adversarial grid test IFCs and their *.expected.json.

Every entity is created explicitly (no ifcopenshell.api), so the file holds exactly what is
written here. The expected values are computed with this file's own small matrix code from the
construction parameters, NOT with ifcopenshell; check_expected.py then cross-checks them with
ifcopenshell.util.placement and ifcopenshell.geom.

Run:  python gen_tests.py      (writes into this folder)
"""
import json, math, os, uuid
import ifcopenshell, ifcopenshell.guid

HERE = os.path.dirname(os.path.abspath(__file__))

# ---------------------------------------------------------------- small matrix code (hand side)
def norm(v):
    l = math.sqrt(sum(c * c for c in v)); return [c / l for c in v]
def cross(a, b):
    return [a[1]*b[2]-a[2]*b[1], a[2]*b[0]-a[0]*b[2], a[0]*b[1]-a[1]*b[0]]
def dot(a, b): return sum(x*y for x, y in zip(a, b))
def mat3d(loc, z=(0, 0, 1), x=(1, 0, 0)):
    z = norm(z); x = [x[i] - dot(x, z) * z[i] for i in range(3)]; x = norm(x); y = cross(z, x)
    return [[x[0], y[0], z[0], loc[0]], [x[1], y[1], z[1], loc[1]], [x[2], y[2], z[2], loc[2]], [0, 0, 0, 1]]
def mat2d(loc, x=(1, 0)):
    x = norm(list(x)); y = [-x[1], x[0]]
    return [[x[0], y[0], 0, loc[0]], [x[1], y[1], 0, loc[1]], [0, 0, 1, 0], [0, 0, 0, 1]]
def mul(a, b):
    return [[sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)] for i in range(4)]
def app(m, p):
    p = list(p) + [0.0] * (3 - len(p))
    return [m[i][0]*p[0] + m[i][1]*p[1] + m[i][2]*p[2] + m[i][3] for i in range(3)]
def rot(deg): return (math.cos(math.radians(deg)), math.sin(math.radians(deg)))
I4 = mat3d((0, 0, 0))
def r6(p): return [round(c, 6) for c in p]

# ---------------------------------------------------------------- IFC writing helpers
class W:
    def __init__(self, schema, length, angle="RADIAN", wcs=None, true_north=None):
        self.f = ifcopenshell.file(schema=schema); self.schema = schema; f = self.f
        self.c = f.create_entity
        self.length_unit_m = {"MILLI": 0.001, "METRE": 1.0, "FOOT": 0.3048}[length]
        self.oh = None
        if schema == "IFC2X3" or True:
            person = self.c("IfcPerson", FamilyName="Reviewer")
            org = self.c("IfcOrganization", Name="T10 review")
            pao = self.c("IfcPersonAndOrganization", ThePerson=person, TheOrganization=org)
            appl = self.c("IfcApplication", ApplicationDeveloper=org, Version="1", ApplicationFullName="gen_tests.py", ApplicationIdentifier="gen_tests")
            self.oh = self.c("IfcOwnerHistory", OwningUser=pao, OwningApplication=appl, ChangeAction="ADDED", LastModifiedDate=1765843200, CreationDate=1765843200)
        units = []
        if length == "MILLI":
            units.append(self.c("IfcSIUnit", UnitType="LENGTHUNIT", Prefix="MILLI", Name="METRE"))
        elif length == "METRE":
            units.append(self.c("IfcSIUnit", UnitType="LENGTHUNIT", Name="METRE"))
        else:
            m = self.c("IfcSIUnit", UnitType="LENGTHUNIT", Name="METRE")
            dims = self.c("IfcDimensionalExponents", 1, 0, 0, 0, 0, 0, 0)
            units.append(self.c("IfcConversionBasedUnit", Dimensions=dims, UnitType="LENGTHUNIT", Name="FOOT",
                                ConversionFactor=self.c("IfcMeasureWithUnit", f.create_entity("IfcLengthMeasure", 0.3048), m)))
        rad = self.c("IfcSIUnit", UnitType="PLANEANGLEUNIT", Name="RADIAN")
        if angle == "DEGREE":
            dims0 = self.c("IfcDimensionalExponents", 0, 0, 0, 0, 0, 0, 0)
            units.append(self.c("IfcConversionBasedUnit", Dimensions=dims0, UnitType="PLANEANGLEUNIT", Name="DEGREE",
                                ConversionFactor=self.c("IfcMeasureWithUnit", f.create_entity("IfcPlaneAngleMeasure", math.pi / 180), rad)))
        else:
            units.append(rad)
        self.ua = self.c("IfcUnitAssignment", units)
        wcs = wcs or {"loc": (0., 0., 0.), "x": (1., 0., 0.)}
        self.wcs_matrix = mat3d(wcs["loc"], (0, 0, 1), wcs["x"])
        self.ctx = self.c("IfcGeometricRepresentationContext", ContextType="Model", CoordinateSpaceDimension=3, Precision=1e-5,
                          WorldCoordinateSystem=self.a3(wcs["loc"], x=wcs["x"]),
                          TrueNorth=self.c("IfcDirection", true_north) if true_north else None)
        self.body = self.sub("Body", "MODEL_VIEW")
        self.axisctx = self.sub("Axis", "GRAPH_VIEW")
        self.fpctx = self.sub("FootPrint", "MODEL_VIEW")
        self.project = self.c("IfcProject", self.g(), self.oh, Name="T10 grid test", RepresentationContexts=[self.ctx], UnitsInContext=self.ua)

    def g(self): return ifcopenshell.guid.new()
    def sub(self, ident, view):
        return self.c("IfcGeometricRepresentationSubContext", ContextIdentifier=ident, ContextType="Model", ParentContext=self.ctx, TargetView=view)
    def pt(self, p): return self.c("IfcCartesianPoint", [float(v) for v in p])
    def d(self, v): return self.c("IfcDirection", [float(c) for c in v])
    def a3(self, loc, z=None, x=None):
        if x and not z: z = (0., 0., 1.)   # WR5: Axis and RefDirection both or neither
        return self.c("IfcAxis2Placement3D", self.pt(loc), self.d(z) if z else None, self.d(x) if x else None)
    def a2(self, loc, x=None):
        return self.c("IfcAxis2Placement2D", self.pt(loc), self.d(x) if x else None)
    def lp(self, rel, rp):
        return self.c("IfcLocalPlacement", rel, rp)
    def agg(self, parent, children):
        self.c("IfcRelAggregates", self.g(), self.oh, RelatingObject=parent, RelatedObjects=children)
    def contain(self, struct, elems):
        self.c("IfcRelContainedInSpatialStructure", self.g(), self.oh, RelatedElements=elems, RelatingStructure=struct)
    def spatial(self, cls, name, placement, **kw):
        if self.schema == "IFC2X3":
            kw.setdefault("CompositionType", "ELEMENT")
        return self.c(cls, self.g(), self.oh, Name=name, ObjectPlacement=placement, **kw)

    # curves -------------------------------------------------------------------------------
    def polyline(self, pts): return self.c("IfcPolyline", [self.pt(p) for p in pts])
    def indexed(self, pts):
        return self.c("IfcIndexedPolyCurve", self.c("IfcCartesianPointList2D", [[float(a) for a in p] for p in pts]), None, False)
    def line(self, p, d, mag=1.0):
        return self.c("IfcLine", self.pt(p), self.c("IfcVector", self.d(d), float(mag)))
    def circle(self, c, r, x=None): return self.c("IfcCircle", self.a2(c, x), float(r))
    def trim_param(self, basis, t1, t2, sense=True):
        return self.c("IfcTrimmedCurve", basis, [self.c("IfcParameterValue", float(t1))], [self.c("IfcParameterValue", float(t2))], sense, "PARAMETER")
    def trim_pts(self, basis, p1, p2, sense=True):
        return self.c("IfcTrimmedCurve", basis, [self.pt(p1)], [self.pt(p2)], sense, "CARTESIAN")
    def offset(self, basis, dist): return self.c("IfcOffsetCurve2D", basis, float(dist), False)

    # products -----------------------------------------------------------------------------
    def grid(self, name, placement, U, V, Wx=None, footprint=None, ptype=None):
        """U/V/W: lists of (tag, curve, sameSense). footprint: list of curves or None."""
        mk = lambda lst: [self.c("IfcGridAxis", t, cv, ss) for (t, cv, ss) in lst]
        rep = None
        if footprint is not None:
            rep = self.c("IfcProductDefinitionShape", None, None, [self.c("IfcShapeRepresentation", self.fpctx, "FootPrint", "GeometricCurveSet",
                                                                          [self.c("IfcGeometricCurveSet", footprint)])])
        kw = dict(Name=name, ObjectPlacement=placement, Representation=rep, UAxes=mk(U), VAxes=mk(V), WAxes=mk(Wx) if Wx else None)
        if ptype and self.schema != "IFC2X3": kw["PredefinedType"] = ptype
        return self.c("IfcGrid", self.g(), self.oh, **kw)

    def column(self, name, placement, size, height):
        prof = self.c("IfcRectangleProfileDef", "AREA", None, self.a2((0., 0.)), float(size), float(size))
        solid = self.c("IfcExtrudedAreaSolid", prof, self.a3((0., 0., 0.)), self.d((0, 0, 1)), float(height))
        rep = self.c("IfcProductDefinitionShape", None, None, [self.c("IfcShapeRepresentation", self.body, "Body", "SweptSolid", [solid])])
        return self.c("IfcColumn", self.g(), self.oh, Name=name, ObjectPlacement=placement, Representation=rep)

    def wall(self, name, placement, length, thick, height):
        axis = self.c("IfcShapeRepresentation", self.axisctx, "Axis", "Curve2D", [self.polyline([(0., 0.), (float(length), 0.)])])
        prof = self.c("IfcRectangleProfileDef", "AREA", None, self.a2((length / 2, 0.)), float(length), float(thick))
        solid = self.c("IfcExtrudedAreaSolid", prof, self.a3((0., 0., 0.)), self.d((0, 0, 1)), float(height))
        body = self.c("IfcShapeRepresentation", self.body, "Body", "SweptSolid", [solid])
        return self.c("IfcWall", self.g(), self.oh, Name=name, ObjectPlacement=placement,
                      Representation=self.c("IfcProductDefinitionShape", None, None, [axis, body]))

    def write(self, name):
        p = os.path.join(HERE, name + ".ifc"); self.f.write(p); return p

# ---------------------------------------------------------------- expected-value bookkeeping
class Exp:
    def __init__(self, w, name, notes):
        self.w = w; self.s = w.length_unit_m
        self.d = {"file": name + ".ifc", "schema": w.schema, "length_unit_m": self.s,
                  "frame": "metres; world = full IfcLocalPlacement chain applied. 'wcs' variants also apply the context "
                           "WorldCoordinateSystem. IfcMapConversion / TrueNorth are NOT applied (see notes).",
                  "wcs_matrix_file_units": w.wcs_matrix, "notes": notes, "grids": [], "columns": [], "walls": []}
    def m(self, p): return r6([c * self.s for c in p])
    def wcs(self, p): return r6([c * self.s for c in app(self.w.wcs_matrix, p)])
    def grid(self, ent, M, axes, has_rep):
        """axes: list of dicts with family, tag, kind and either pts (intended direction, grid coords),
        or arc (c, r, a0, a1 deg, CCW), or line (through, dir, covers=[grid pts])."""
        out = []
        for a in axes:
            e = {"family": a["family"], "tag": a["tag"], "curve": a["curve"], "sameSense": a.get("ss", True)}
            if "pts" in a:
                wp = [app(M, p) for p in a["pts"]]
                e.update(bounded=True, start=self.m(wp[0]), end=self.m(wp[-1]), points=[self.m(p) for p in wp],
                         start_wcs=self.wcs(wp[0]), end_wcs=self.wcs(wp[-1]))
            elif "arc" in a:
                c, r, a0, a1 = a["arc"]; n = 8
                gp = [(c[0] + r * math.cos(math.radians(a0 + (a1 - a0) * i / n)), c[1] + r * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]
                wp = [app(M, p) for p in gp]
                e.update(bounded=True, arc={"center": self.m(app(M, c)), "radius_m": round(r * self.s, 6), "from_deg_in_grid": a0, "to_deg_in_grid": a1},
                         start=self.m(wp[0]), end=self.m(wp[-1]), points=[self.m(p) for p in wp],
                         start_wcs=self.wcs(wp[0]), end_wcs=self.wcs(wp[-1]))
            else:
                p, dvec, covers = a["line"]
                wp = app(M, p); wd = [M[i][0] * dvec[0] + M[i][1] * dvec[1] for i in range(3)]
                e.update(bounded=False, through=self.m(wp), direction=r6(norm(wd)),
                         must_cover=[self.m(app(M, q)) for q in covers],
                         note="IfcLine is unbounded: no end points exist. A reader must clip it (e.g. to the extent of the "
                              "other family's axes or the grid's footprint) and must draw through every must_cover point.")
            if a.get("why"): e["trap"] = a["why"]
            out.append(e)
        self.d["grids"].append({"globalId": ent.GlobalId, "name": ent.Name, "has_representation": has_rep,
                                "placement_matrix_file_units": [[round(v, 9) for v in row] for row in M], "axes": out})
    def column(self, ent, M, at, dist_m=0.0):
        o = app(M, (0, 0, 0))
        self.d["columns"].append({"globalId": ent.GlobalId, "name": ent.Name, "origin": self.m(o), "origin_wcs": self.wcs(o),
                                  "nearest_intersection": at, "dist_xy_m": round(dist_m, 6)})
    def wall(self, ent, M, length, at_start, at_end):
        a, b = app(M, (0, 0, 0)), app(M, (length, 0, 0))
        self.d["walls"].append({"globalId": ent.GlobalId, "name": ent.Name, "axis_start": self.m(a), "axis_end": self.m(b),
                                "start_at": at_start, "end_at": at_end})
    def write(self, extra=None):
        if extra: self.d.update(extra)
        with open(os.path.join(HERE, self.d["file"].replace(".ifc", ".expected.json")), "w", encoding="utf-8") as fh:
            json.dump(self.d, fh, indent=1, ensure_ascii=False)

# ======================================================================== T1: IFC2X3, millimetres
def t1():
    name = "t1_ifc2x3_mm_deep_chain"
    w = W("IFC2X3", "MILLI")
    # chain: site (100 m, 50 m) rot 30 -> building +10 m x -> storey z +3 m rot 15 -> grid 2D (2 m, 1 m) rot 90
    Ms = mat3d((100000., 50000., 0.), x=(*rot(30), 0)); site_p = w.lp(None, w.a3((100000., 50000., 0.), x=(*rot(30), 0.)))
    Mb = mul(Ms, mat3d((10000., 0., 0.))); bld_p = w.lp(site_p, w.a3((10000., 0., 0.)))
    Mst = mul(Mb, mat3d((0., 0., 3000.), x=(*rot(15), 0))); st_p = w.lp(bld_p, w.a3((0., 0., 3000.), x=(*rot(15), 0.)))
    site = w.spatial("IfcSite", "Site", site_p); bld = w.spatial("IfcBuilding", "Hus 1", bld_p)
    st = w.spatial("IfcBuildingStorey", "Plan 2", st_p, Elevation=3000.)
    w.agg(w.project, [site]); w.agg(site, [bld]); w.agg(bld, [st])
    Mg = mul(Mst, mat2d((2000., 1000.), (0., 1.))); g_p = w.lp(st_p, w.a2((2000., 1000.), (0., 1.)))
    U = [("A", [(0, -1500), (0, 11500)], True), ("B", [(6000, -1500), (6000, 11500)], False), ("C", [(12000, -1500), (12000, 11500)], True)]
    V = [("1", [(-1500, 0), (13500, 0)], True), (None, [(-1500, 5000), (13500, 5000)], True), ("3", [(-1500, 10000), (13500, 10000)], True)]
    curves = {}
    def mk(lst):
        out = []
        for tag, pts, ss in lst:
            cv = w.polyline(pts if ss else list(reversed(pts)))   # SameSense .F.: curve written backwards
            curves[(tag, pts[0])] = cv; out.append((tag, cv, ss))
        return out
    Ua, Va = mk(U), mk(V)
    grid = w.grid("Rutnät A", g_p, Ua, Va, footprint=[c for (_, c, _) in Ua + Va])
    cols, walls = [], []
    E = Exp(w, name, [
        "IFC2X3 in millimetres: every coordinate must be scaled by 0.001.",
        "Placement chain 4 levels: site (rot 30 deg) -> building -> storey (z +3000, rot 15 deg) -> grid with a 2D IfcAxis2Placement2D rotated 90 deg.",
        "Axis B is written backwards with SameSense=.F.; its intended direction (start/end below) is bottom-to-top like A and C.",
        "V axis 2 has no AxisTag ($).",
        "Representation present (FootPrint GeometricCurveSet sharing the axis curve instances).",
        "Grid world rotation = 30 + 15 + 90 = 135 deg about Z."])
    E.grid(grid, Mg, [dict(family="U", tag=t, curve="IfcPolyline", pts=p, ss=s, why=None if s else "SameSense=.F.: curve points are stored end->start")
                      for t, p, s in U] + [dict(family="V", tag=t, curve="IfcPolyline", pts=p) for t, p, s in V], True)
    spots = [("K1", (0, 0), ("A", "1"), 0.0), ("K2", (6000, 5000), ("B", None), 0.0), ("K3", (12000, 10000), ("C", "3"), 0.0),
             ("K4 off-grid", (12120, -80), ("C", "1"), math.hypot(120, -80) / 1000)]
    for nm, gp, at, dist in spots:
        sp = app(mat2d((2000., 1000.), (0., 1.)), gp)      # grid coords -> storey coords
        p = w.lp(st_p, w.a3((sp[0], sp[1], 0.)))
        c = w.column(nm, p, 400., 3000.); cols.append(c)
        E.column(c, mul(Mst, mat3d((sp[0], sp[1], 0.))), {"grid": "Rutnät A", "U": at[0], "V": at[1]}, dist)
    # wall along V axis "1" from A to C: storey coords (2000,1000)->(2000,13000)
    wp = w.lp(st_p, w.a3((2000., 1000., 0.), x=(0., 1., 0.)))
    wl = w.wall("Vägg A1-C1", wp, 12000., 200., 3000.); walls.append(wl)
    E.wall(wl, mul(Mst, mat3d((2000., 1000., 0.), x=(0, 1, 0))), 12000., {"U": "A", "V": "1"}, {"U": "C", "V": "1"})
    w.contain(st, [grid] + cols + walls)
    w.write(name); E.write()

# ======================================================================== T2: IFC4, metres, degrees, WCS + MapConversion
def t2():
    name = "t2_ifc4_m_radial_line_wcs_map"
    wcs = {"loc": (500., 200., 0.), "x": (1., 0., 0.)}
    w = W("IFC4", "METRE", angle="DEGREE", wcs=wcs, true_north=(-0.5, 0.8660254037844386))
    crs = w.c("IfcProjectedCRS", Name="EPSG:3006", Description="SWEREF 99 TM", MapUnit=w.c("IfcSIUnit", UnitType="LENGTHUNIT", Name="METRE"))
    w.c("IfcMapConversion", SourceCRS=w.ctx, TargetCRS=crs, Eastings=150000., Northings=6580000., OrthogonalHeight=10.,
        XAxisAbscissa=math.cos(math.radians(10)), XAxisOrdinate=math.sin(math.radians(10)), Scale=1.0)
    site_p = w.lp(None, w.a3((0., 0., 0.))); site = w.spatial("IfcSite", "Site", site_p)
    bld_p = w.lp(site_p, w.a3((0., 0., 0.))); bld = w.spatial("IfcBuilding", "Hus 2", bld_p)
    st_p = w.lp(bld_p, w.a3((0., 0., 4.))); st = w.spatial("IfcBuildingStorey", "Plan 1", st_p, Elevation=4.)
    w.agg(w.project, [site]); w.agg(site, [bld]); w.agg(bld, [st])
    Mst = mat3d((0., 0., 4.))
    # --- G1 radial, absolute placement, no representation
    g1_p = w.lp(None, w.a3((20., 10., 4.))); Mg1 = mat3d((20., 10., 4.))
    U1 = []
    for tag, ang in (("R1", 0), ("R2", 45), ("R3", 90)):
        U1.append((tag, w.polyline([(0., 0.), (12 * math.cos(math.radians(ang)), 12 * math.sin(math.radians(ang)))]), True))
    circ5 = w.circle((0., 0.), 5.)
    circ10 = w.circle((0., 0.), 10.)
    V1 = [("a", w.trim_param(circ5, 0., 90.), True),                     # parameters in DEGREES (file plane angle unit)
          ("b", w.trim_pts(circ10, (10., 0.), (0., 10.)), True)]
    g1 = w.grid("Radiellt", g1_p, U1, V1, ptype="RADIAL")
    # --- G2 rectangular, relative to storey, with a footprint
    g2_p = w.lp(st_p, w.a3((40., 0., 0.))); Mg2 = mul(Mst, mat3d((40., 0., 0.)))
    lineX1 = w.line((0., 0.), (0., 1.), 1.0)
    x2 = w.trim_param(w.line((8., 0.), (0., 1.), 2.0), 0., 6.)            # magnitude 2 -> ends at (8, 12)
    x3 = w.offset(w.polyline([(8., 0.), (8., 12.)]), -8.)                  # negative = right of tangent -> x = 16
    U2 = [("X1", lineX1, True), ("X2", x2, True), ("X3", x3, True)]
    V2 = [("Y1", w.polyline([(-2., 0.), (18., 0.)]), True), ("Y2", w.polyline([(-2., 6.), (18., 6.)]), True),
          ("Y3", w.indexed([(-2., 12.), (18., 12.)]), True)]
    fp = [w.polyline([(x, -2.), (x, 14.)]) for x in (0., 8., 16.)] + [c for (_, c, _) in V2]
    g2 = w.grid("Rektangulärt", g2_p, U2, V2, footprint=fp, ptype="RECTANGULAR")
    E = Exp(w, name, [
        "IFC4, metres, plane angle unit DEGREE (conversion based).",
        "Context WorldCoordinateSystem is at (500, 200, 0) m: 'start'/'end' leave it out, 'start_wcs'/'end_wcs' include it. "
        "Whichever a viewer uses, grids and model geometry must use the SAME choice; column-to-intersection distances do not depend on it.",
        "TrueNorth (-0.5, 0.866) and an IfcMapConversion (E 150000, N 6580000, 10 deg) are present: neither moves geometry in the "
        "engineering frame, so a grid drawn with the model must ignore both unless the model geometry is also map-converted.",
        "Grid 'Radiellt': absolute placement (no PlacementRelTo), NO representation, contained in IfcSite. V axis 'a' is an "
        "IfcTrimmedCurve on an IfcCircle trimmed by PARAMETER 0..90 in degrees (the file's plane angle unit); reading 90 as radians is wrong. "
        "V axis 'b' is trimmed by Cartesian points.",
        "Grid 'Rektangulärt': placed relative to the storey (z = 4). X1 is an UNBOUNDED IfcLine. X2 is an IfcTrimmedCurve over an "
        "IfcLine with IfcVector.Magnitude 2 trimmed by parameter 0..6, so it ends at y = 12, not 6. X3 is an IfcOffsetCurve2D of "
        "(8,0)->(8,12) with Distance -8: positive is to the LEFT of the tangent, so X3 lies at x = 16. Y3 is an IfcIndexedPolyCurve. "
        "Its FootPrint representation holds separate polylines from y=-2 to 14 for X1..X3 (not the axis curve instances)."])
    E.grid(g1, Mg1, [dict(family="U", tag=t, curve="IfcPolyline", pts=[(0, 0), (12 * math.cos(math.radians(a)), 12 * math.sin(math.radians(a)))])
                     for t, a in (("R1", 0), ("R2", 45), ("R3", 90))] +
           [dict(family="V", tag="a", curve="IfcTrimmedCurve(IfcCircle) PARAMETER deg", arc=((0, 0), 5, 0, 90), why="trim parameters are degrees"),
            dict(family="V", tag="b", curve="IfcTrimmedCurve(IfcCircle) CARTESIAN", arc=((0, 0), 10, 0, 90))], False)
    E.grid(g2, Mg2, [dict(family="U", tag="X1", curve="IfcLine", line=((0, 0), (0, 1), [(0, 0), (0, 6), (0, 12)]), why="unbounded"),
                     dict(family="U", tag="X2", curve="IfcTrimmedCurve(IfcLine mag 2) PARAMETER", pts=[(8, 0), (8, 12)], why="IfcVector.Magnitude=2"),
                     dict(family="U", tag="X3", curve="IfcOffsetCurve2D(-8)", pts=[(16, 0), (16, 12)], why="offset sign: positive = left"),
                     dict(family="V", tag="Y1", curve="IfcPolyline", pts=[(-2, 0), (18, 0)]),
                     dict(family="V", tag="Y2", curve="IfcPolyline", pts=[(-2, 6), (18, 6)]),
                     dict(family="V", tag="Y3", curve="IfcIndexedPolyCurve", pts=[(-2, 12), (18, 12)])], True)
    cols = []
    for nm, gl, gname, at in (("K-R2a", (20 + 5 * math.cos(math.radians(45)), 10 + 5 * math.sin(math.radians(45))), "Radiellt", ("R2", "a")),
                              ("K-R3b", (20., 20.), "Radiellt", ("R3", "b")), ("K-R1b", (30., 10.), "Radiellt", ("R1", "b")),
                              ("K-X1Y1", (40., 0.), "Rektangulärt", ("X1", "Y1")), ("K-X2Y2", (48., 6.), "Rektangulärt", ("X2", "Y2")),
                              ("K-X3Y3", (56., 12.), "Rektangulärt", ("X3", "Y3"))):
        p = w.lp(st_p, w.a3((gl[0], gl[1], 0.))); c = w.column(nm, p, 0.4, 3.); cols.append(c)
        E.column(c, mul(Mst, mat3d((gl[0], gl[1], 0.))), {"grid": gname, "U": at[0], "V": at[1]})
    wp = w.lp(st_p, w.a3((40., 6., 0.))); wl = w.wall("Vägg X1-X3 längs Y2", wp, 16., 0.2, 3.)
    E.wall(wl, mul(Mst, mat3d((40., 6., 0.))), 16., {"U": "X1", "V": "Y2"}, {"U": "X3", "V": "Y2"})
    w.contain(site, [g1]); w.contain(st, [g2] + cols + [wl])
    w.write(name); E.write({"map_conversion": {"Eastings": 150000, "Northings": 6580000, "OrthogonalHeight": 10, "rotation_deg": 10, "Scale": 1.0},
                            "true_north": [-0.5, 0.866025]})

# ======================================================================== T3: IFC4X3_ADD2, feet, grid per storey, W axes
def t3():
    name = "t3_ifc4x3_ft_storeys_triangular"
    w = W("IFC4X3_ADD2", "FOOT")
    site_p = w.lp(None, w.a3((0., 0., 100.))); site = w.spatial("IfcSite", "Site", site_p)       # site z = 100 ft
    bld_p = w.lp(site_p, w.a3((0., 0., 0.))); bld = w.spatial("IfcBuilding", "Hus 3", bld_p)
    s1_p = w.lp(bld_p, w.a3((0., 0., 0.))); s1 = w.spatial("IfcBuildingStorey", "Plan 1", s1_p, Elevation=0.)
    s2_p = w.lp(bld_p, w.a3((0., 0., 12.))); s2 = w.spatial("IfcBuildingStorey", "Plan 2", s2_p, Elevation=12.)
    w.agg(w.project, [site]); w.agg(site, [bld]); w.agg(bld, [s1, s2])
    Ms1 = mat3d((0., 0., 100.)); Ms2 = mat3d((0., 0., 112.))
    # S1: rectangular, no representation, placement = storey origin
    g1_p = w.lp(s1_p, w.a3((0., 0., 0.))); Mg1 = Ms1
    U1 = [("A", w.polyline([(0., -5.), (0., 45.)]), True), ("B", w.polyline([(20., -5.), (20., 45.)]), True)]
    V1 = [("1", w.polyline([(-5., 0.), (25., 0.)]), True), ("2", w.polyline([(-5., 40.), (25., 40.)]), True)]
    g1 = w.grid("Plan 1 rutnät", g1_p, U1, V1, ptype="RECTANGULAR")
    # S2: triangular, side 20 ft, placed at (10,10) rotated 45 deg in storey 2, with a footprint
    h = 20 * math.sin(math.radians(60))
    g2_p = w.lp(s2_p, w.a3((10., 10., 0.), x=(*rot(45), 0.))); Mg2 = mul(Ms2, mat3d((10., 10., 0.), x=(*rot(45), 0)))
    dV = (0.5, h / 20); dW = (-0.5, h / 20)
    seg = lambda p, d: [(p[0] - 5 * d[0], p[1] - 5 * d[1]), (p[0] + 25 * d[0], p[1] + 25 * d[1])]
    Udef = [("U1", [(-5., 0.), (45., 0.)], True, "pl"), (None, [(-5., h), (45., h)], True, "pl")]
    Vdef = [("V1", seg((0., 0.), dV), True, "pl"), ("V2", seg((20., 0.), dV), True, "idx")]
    Wdef = [("W1", seg((20., 0.), dW), False, "pl"), ("W2", seg((40., 0.), dW), True, "pl")]
    def mk(lst):
        out = []
        for tag, pts, ss, kind in lst:
            stored = pts if ss else list(reversed(pts))
            out.append((tag, w.polyline(stored) if kind == "pl" else w.indexed(stored), ss))
        return out
    U2, V2, W2 = mk(Udef), mk(Vdef), mk(Wdef)
    g2 = w.grid("Plan 2 triangulärt", g2_p, U2, V2, W2, footprint=[c for (_, c, _) in U2 + V2 + W2], ptype="TRIANGULAR")
    E = Exp(w, name, [
        "IFC4X3_ADD2 in FEET (IfcConversionBasedUnit FOOT = 0.3048 m).",
        "IfcSite at z = 100 ft; storey 2 at +12 ft. One grid per storey, each contained in its own storey; each grid's z is its storey's.",
        "'Plan 1 rutnät': no representation. 'Plan 2 triangulärt': U, V and W axes (TRIANGULAR), placed at (10,10) ft rotated 45 deg, "
        "with a FootPrint. Second U axis has no tag. V2 is an IfcIndexedPolyCurve. W1 is stored backwards with SameSense=.F.",
        "In IFC4X3 IfcGrid is an IfcPositioningElement; ObjectPlacement is mandatory (HasPlacement)."])
    E.grid(g1, Mg1, [dict(family="U", tag="A", curve="IfcPolyline", pts=[(0, -5), (0, 45)]), dict(family="U", tag="B", curve="IfcPolyline", pts=[(20, -5), (20, 45)]),
                     dict(family="V", tag="1", curve="IfcPolyline", pts=[(-5, 0), (25, 0)]), dict(family="V", tag="2", curve="IfcPolyline", pts=[(-5, 40), (25, 40)])], False)
    E.grid(g2, Mg2, [dict(family=f, tag=t, curve="IfcPolyline" if k == "pl" else "IfcIndexedPolyCurve", pts=p, ss=s,
                          why=None if s else "SameSense=.F.: curve points stored end->start")
                     for f, lst in (("U", Udef), ("V", Vdef), ("W", Wdef)) for t, p, s, k in lst], True)
    cols = []
    for nm, stp, gp, gname, at, Ms, sref in (("K-B2", s1_p, (20., 40.), "Plan 1 rutnät", {"U": "B", "V": "2"}, Ms1, None),
                                             ("K-U2V1W1", s2_p, (10., h), "Plan 2 triangulärt", {"U": None, "V": "V1", "W": "W1"}, Ms2, 1),
                                             ("K-U1V2W1", s2_p, (20., 0.), "Plan 2 triangulärt", {"U": "U1", "V": "V2", "W": "W1"}, Ms2, 1)):
        sp = gp if sref is None else app(mat3d((10., 10., 0.), x=(*rot(45), 0)), gp)
        c = w.column(nm, w.lp(stp, w.a3((sp[0], sp[1], 0.))), 1.5, 10.); cols.append((c, stp))
        E.column(c, mul(Ms, mat3d((sp[0], sp[1], 0.))), dict(grid=gname, **at))
    wl = w.wall("Vägg A1-A2", w.lp(s1_p, w.a3((0., 0., 0.), x=(0., 1., 0.))), 40., 0.66, 10.)
    E.wall(wl, mul(Ms1, mat3d((0., 0., 0.), x=(0, 1, 0))), 40., {"U": "A", "V": "1"}, {"U": "A", "V": "2"})
    w.contain(s1, [g1, cols[0][0], wl]); w.contain(s2, [g2, cols[1][0], cols[2][0]])
    w.write(name); E.write()

# ======================================================================== T4: IFC4 edge cases (intentionally partly invalid)
def t4():
    name = "t4_ifc4_mm_noplacement_2d_circle"
    w = W("IFC4", "MILLI")
    site_p = w.lp(None, w.a3((0., 0., 0.))); site = w.spatial("IfcSite", "Site", site_p)
    bld_p = w.lp(site_p, w.a3((0., 0., 0.))); bld = w.spatial("IfcBuilding", "Hus 4", bld_p)
    st_p = w.lp(bld_p, w.a3((0., 0., 0.))); st = w.spatial("IfcBuildingStorey", "Plan 0", st_p, Elevation=0.)
    w.agg(w.project, [site]); w.agg(site, [bld]); w.agg(bld, [st])
    # G-A: NO ObjectPlacement (violates HasPlacement), no representation
    ga = w.grid("Utan placering", None, [("P", w.polyline([(0., 0.), (0., 5000.)]), True)], [("Q", w.polyline([(-1000., 2000.), (1000., 2000.)]), True)])
    # G-B: absolute 2D placement (no PlacementRelTo) at (30 m, 0) rotated -90 deg; a full IfcCircle axis
    gb_p = w.lp(None, w.a2((30000., 0.), (0., -1.))); Mgb = mat2d((30000., 0.), (0., -1.))
    gb = w.grid("2D absolut", gb_p, [("M", w.polyline([(-6000., 0.), (6000., 0.)]), True)],
                [("Ring", w.circle((0., 0.), 4000.), True)])
    E = Exp(w, name, [
        "IFC4 in millimetres.",
        "'Utan placering' has no ObjectPlacement: the file FAILS IfcGrid.HasPlacement on purpose. A reader must not crash; drawing it "
        "in the world frame (identity) or skipping it with a note are both defensible, but it must be reported.",
        "'2D absolut' uses an IfcAxis2Placement2D with no PlacementRelTo (valid: WR21 is TRUE when there is no parent); z = 0; rotated -90 deg.",
        "Its V axis 'Ring' is a full IfcCircle (closed, bounded): it intersects axis M twice, at (+-4000, 0) in grid coords "
        "(informal proposition 2 of IfcGrid says axes should not intersect twice; it is not a formal rule)."])
    E.d["grids"].append({"globalId": ga.GlobalId, "name": ga.Name, "has_representation": False, "placement": None,
                         "axes": [{"family": "U", "tag": "P", "start_if_identity": [0, 0, 0], "end_if_identity": [0, 5, 0]},
                                  {"family": "V", "tag": "Q", "start_if_identity": [-1, 2, 0], "end_if_identity": [1, 2, 0]}],
                         "expected_behaviour": "no crash; report missing placement"})
    E.grid(gb, Mgb, [dict(family="U", tag="M", curve="IfcPolyline", pts=[(-6000, 0), (6000, 0)]),
                     dict(family="V", tag="Ring", curve="IfcCircle (full)", arc=((0, 0), 4000, 0, 360))], False)
    c = w.column("K-M-Ring", w.lp(st_p, w.a3((30000., -4000., 0.))), 400., 3000.)   # grid (4000,0) -> rot -90 -> (0,-4000) + (30000,0)
    E.column(c, mat3d((30000., -4000., 0.)), {"grid": "2D absolut", "U": "M", "V": "Ring"})
    w.contain(st, [ga, gb, c])
    w.write(name); E.write()

if __name__ == "__main__":
    for fn in (t1, t2, t3, t4): fn()
    print("written:", sorted(n for n in os.listdir(HERE) if n.endswith((".ifc", ".json"))))
