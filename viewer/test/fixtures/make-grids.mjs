/**
 * Writes the grid fixtures: test/fixtures/grids-ifc2x3.ifc, grids-ifc4.ifc and
 * grids-ifc4x3.ifc. Each has a grid and columns and a wall at known grid
 * intersections, so the drawn grid can be checked against the model by eye and
 * by number. Run it again only to change them: `node test/fixtures/make-grids.mjs`.
 * The expected positions are written out by hand in test/grids.test.mjs, not
 * taken from here.
 *
 * grids-ifc2x3.ifc (millimetres)
 *   site -> building at (10 000, 20 000, 0) -> storey "Plan 1" at z 3 000 -> grid
 *   with an IfcAxis2Placement2D turned 90° (RefDirection (0, 1)): local (x, y) is
 *   world (10 000 - y, 20 000 + x, 3 000).
 *   U "1" IfcPolyline x=0, "2" IfcTrimmedCurve on an IfcLine by parameter (Dir
 *   magnitude 1000, so parameters -1..9), "3" IfcPolyline x=12 000 with
 *   SameSense .F.; V "A" IfcPolyline y=0, "B" an unbounded IfcLine at y=8 000.
 *   A FootPrint representation repeats axes 1, 3 and A (not to be drawn twice).
 *   Columns at 1/A, 2/A, 1/B and 3/B, a wall along B. A second grid has no
 *   ObjectPlacement (invalid by WR41: refused).
 *
 * grids-ifc4.ifc (metres, angles in DEGREES by an IfcConversionBasedUnit)
 *   site -> building at (100, 50, 0) -> storey "Plan 2" at z 4 -> grid at (2, 3)
 *   turned 30° (IfcAxis2Placement3D RefDirection): a radial grid, no Representation.
 *   U "R5" trimmed circle by points (CARTESIAN), "R10" by parameters 0..90
 *   degrees, "R12" by parameters 90 -> 0 with SenseAgreement .F. (the same quarter),
 *   "R15" an IfcIndexedPolyCurve with an IfcArcIndex, "R8" a whole IfcCircle;
 *   V "0", "45" (SameSense .F.), "90" (IfcIndexedPolyCurve, no segments);
 *   W one skew IfcPolyline with NO AxisTag. IfcMapConversion. Columns at
 *   R5/0, R10/45, R15/90, a wall along V "0" from R5 to R15. A second grid
 *   is placed by an IfcGridPlacement (refused).
 *
 * grids-ifc4x3.ifc (IFC4X3_ADD2, FEET by an IfcConversionBasedUnit)
 *   site -> building -> grid at z 10 ft relative to the BUILDING (as Revit does)
 *   but contained in storey "Level 1" at z 10 ft. U "A", "B" IfcIndexedPolyCurve
 *   over an IfcCartesianPointList2D (as Revit writes them), V "1" IfcPolyline,
 *   "2" IfcTrimmedCurve on an IfcLine by points, "E" an IfcEllipse (not read:
 *   refused), W "D1" an unbounded IfcLine at 45°. IfcMapConversion (4.3 form).
 *   Columns at A/1, B/1, A/2, B/2, a wall along V "1". A second grid is placed by
 *   an IfcLinearPlacement (refused).
 */

import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const f = (v) => {
  const s = Number(v).toPrecision(15).replace(/0+$/, "");
  return s.endsWith(".") ? s : s.includes(".") ? s : `${s}.`;
};

function writer(schema, name) {
  const lines = [];
  let n = 0;
  let guid = 0;
  const e = (s) => {
    n++;
    lines.push(`#${n}=${s};`);
    return `#${n}`;
  };
  // 22 characters of the IFC base64 alphabet, unique within the file.
  const g = () => `'0${(schema.replace(/[^0-9A-Z]/g, "") + "Grid" + String(++guid).padStart(4, "0")).padEnd(21, "0")}'`;
  const P = (...c) => e(`IFCCARTESIANPOINT((${c.map(f).join(",")}))`);
  const D = (...c) => e(`IFCDIRECTION((${c.map(f).join(",")}))`);
  const A3 = (loc, axis = "$", ref = "$") => e(`IFCAXIS2PLACEMENT3D(${loc},${axis},${ref})`);
  const A2 = (loc, ref = "$") => e(`IFCAXIS2PLACEMENT2D(${loc},${ref})`);
  const LP = (rel, at) => e(`IFCLOCALPLACEMENT(${rel},${at})`);
  const text = () => [
    "ISO-10303-21;",
    "HEADER;",
    "FILE_DESCRIPTION(('ViewDefinition [ReferenceView]'),'2;1');",
    `FILE_NAME('${name}','2026-12-16T00:00:00',('Modellvisaren'),(''),'test/fixtures/make-grids.mjs','hand-made','');`,
    `FILE_SCHEMA(('${schema}'));`,
    "ENDSEC;",
    "DATA;",
    ...lines,
    "ENDSEC;",
    "END-ISO-10303-21;",
    "",
  ].join("\n");
  return { e, g, P, D, A3, A2, LP, text };
}

/** The common head: owner history, units, contexts, project, site, building, storey. */
function head(w, { schema, units, building, storey }) {
  const { e, g, P, A3, LP } = w;
  const person = e("IFCPERSON($,'Fixture',$,$,$,$,$,$)");
  const org = e("IFCORGANIZATION($,'Byggstyrning',$,$,$)");
  const po = e(`IFCPERSONANDORGANIZATION(${person},${org},$)`);
  const app = e(`IFCAPPLICATION(${org},'1','Modellvisaren grid fixtures','mv-grids')`);
  const owner = e(`IFCOWNERHISTORY(${po},${app},$,.NOCHANGE.,$,$,$,0)`);
  const ua = e(`IFCUNITASSIGNMENT((${units.join(",")}))`);
  const origin = A3(P(0, 0, 0));
  const context = e(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,${origin},$)`);
  const body = e(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,${context},$,.MODEL_VIEW.,$)`);
  const foot = e(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('FootPrint','Model',*,*,*,*,${context},$,.PLAN_VIEW.,$)`);
  const project = e(`IFCPROJECT(${g()},${owner},'Grids ${schema}',$,$,$,$,(${context}),${ua})`);
  const sitePl = LP("$", A3(P(0, 0, 0)));
  const site = e(`IFCSITE(${g()},${owner},'Site',$,$,${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`);
  const buildingPl = LP(sitePl, A3(P(...building)));
  const bldg = e(`IFCBUILDING(${g()},${owner},'Building',$,$,${buildingPl},$,$,.ELEMENT.,$,$,$)`);
  const storeyPl = LP(buildingPl, A3(P(0, 0, storey.z)));
  const st = e(`IFCBUILDINGSTOREY(${g()},${owner},'${storey.name}',$,$,${storeyPl},$,$,.ELEMENT.,${f(storey.z)})`);
  e(`IFCRELAGGREGATES(${g()},${owner},$,$,${project},(${site}))`);
  e(`IFCRELAGGREGATES(${g()},${owner},$,$,${site},(${bldg}))`);
  e(`IFCRELAGGREGATES(${g()},${owner},$,$,${bldg},(${st}))`);
  return { owner, context, body, foot, project, sitePl, buildingPl, storeyPl, storey: st, building: bldg };
}

/** A box element (column or wall) of `x` by `y`, `z` high, its profile centred at `centre` in its own placement. */
function box(w, h, schema, cls, name, placement, { x, y, z, centre = [0, 0] }) {
  const { e, g, P, D, A3, A2 } = w;
  const profile = e(`IFCRECTANGLEPROFILEDEF(.AREA.,$,${A2(P(...centre))},${f(x)},${f(y)})`);
  const solid = e(`IFCEXTRUDEDAREASOLID(${profile},${A3(P(0, 0, 0))},${D(0, 0, 1)},${f(z)})`);
  const rep = e(`IFCSHAPEREPRESENTATION(${h.body},'Body','SweptSolid',(${solid}))`);
  const shape = e(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
  const tail = schema === "IFC2X3" ? "$" : "$,.NOTDEFINED.";
  return e(`${cls}(${g()},${h.owner},'${name}',$,$,${placement},${shape},${tail})`);
}

const grid = (w, h, schema, { name, placement, representation = "$", u, v, wAxes = null, type = ".NOTDEFINED." }) => {
  const axes = (list) => `(${list.join(",")})`;
  const tail = schema === "IFC2X3" ? "" : `,${type}`;
  return w.e(`IFCGRID(${w.g()},${h.owner},'${name}',$,$,${placement},${representation},${axes(u)},${axes(v)},${wAxes ? axes(wAxes) : "$"}${tail})`);
};
const axis = (w, tag, curve, same = true) => w.e(`IFCGRIDAXIS(${tag === null ? "$" : `'${tag}'`},${curve},${same ? ".T." : ".F."})`);
const contain = (w, h, elements) => w.e(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${w.g()},${h.owner},$,$,(${elements.join(",")}),${h.storey})`);

// ------------------------------------------------------------------ IFC2X3

function ifc2x3() {
  const schema = "IFC2X3";
  const w = writer(schema, "grids-ifc2x3.ifc");
  const { e, P, D, A3, A2, LP } = w;
  const mm = e("IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)");
  const rad = e("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)");
  const h = head(w, { schema, units: [mm, rad], building: [10000, 20000, 0], storey: { name: "Plan 1", z: 3000 } });
  const P2 = (x, y) => P(x, y);
  const poly = (a, b) => e(`IFCPOLYLINE((${P2(...a)},${P2(...b)}))`);
  const c1 = poly([0, -1000], [0, 9000]);
  const line2 = e(`IFCLINE(${P2(6000, 0)},${e(`IFCVECTOR(${D(0, 1)},1000.)`)})`);
  const c2 = e(`IFCTRIMMEDCURVE(${line2},(IFCPARAMETERVALUE(-1.)),(IFCPARAMETERVALUE(9.)),.T.,.PARAMETER.)`);
  const c3 = poly([12000, -1000], [12000, 9000]);
  const cA = poly([-1000, 0], [13000, 0]);
  const cB = e(`IFCLINE(${P2(0, 8000)},${e(`IFCVECTOR(${D(1, 0)},1.)`)})`);
  const u = [axis(w, "1", c1), axis(w, "2", c2), axis(w, "3", c3, false)];
  const v = [axis(w, "A", cA), axis(w, "B", cB)];
  const set = e(`IFCGEOMETRICCURVESET((${c1},${c3},${cA}))`);
  const rep = e(`IFCSHAPEREPRESENTATION(${h.foot},'FootPrint','GeometricCurveSet',(${set}))`);
  const shape = e(`IFCPRODUCTDEFINITIONSHAPE($,$,(${rep}))`);
  const gridPl = LP(h.storeyPl, A2(P2(0, 0), D(0, 1)));
  const g1 = grid(w, h, schema, { name: "Rutnät", placement: gridPl, representation: shape, u, v });
  const g2 = grid(w, h, schema, {
    name: "Utan placering", placement: "$", u: [axis(w, "X", poly([0, 0], [1000, 0]))], v: [axis(w, "Y", poly([0, 0], [0, 1000]))],
  });
  // Columns at 1/A, 2/A, 1/B, 3/B: grid (x, y) is storey (-y, x).
  const at = (x, y) => LP(h.storeyPl, A3(P(-y, x, 0)));
  const columns = [["1/A", 0, 0], ["2/A", 6000, 0], ["1/B", 0, 8000], ["3/B", 12000, 8000]]
    .map(([n, x, y]) => box(w, h, schema, "IFCCOLUMN", `Pelare ${n}`, at(x, y), { x: 400, y: 400, z: 3000 }));
  // A wall along B from 1/B to 3/B: storey (-8000, 0) -> (-8000, 12000).
  const wallPl = LP(h.storeyPl, A3(P(-8000, 0, 0), D(0, 0, 1), D(0, 1, 0)));
  const wall = box(w, h, schema, "IFCWALL", "Vägg B", wallPl, { x: 12000, y: 200, z: 3000, centre: [6000, 0] });
  contain(w, h, [g1, g2, ...columns, wall]);
  return w.text();
}

// -------------------------------------------------------------------- IFC4

function ifc4() {
  const schema = "IFC4";
  const w = writer(schema, "grids-ifc4.ifc");
  const { e, P, D, A3, A2, LP } = w;
  const m = e("IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)");
  const rad = e("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)");
  const dims = e("IFCDIMENSIONALEXPONENTS(0,0,0,0,0,0,0)");
  const degFactor = e(`IFCMEASUREWITHUNIT(IFCPLANEANGLEMEASURE(0.0174532925199433),${rad})`);
  const deg = e(`IFCCONVERSIONBASEDUNIT(${dims},.PLANEANGLEUNIT.,'DEGREE',${degFactor})`);
  const h = head(w, { schema, units: [m, deg], building: [100, 50, 0], storey: { name: "Plan 2", z: 4 } });
  const crs = e("IFCPROJECTEDCRS('EPSG:3006','SWEREF99 TM',$,$,$,$,$)");
  e(`IFCMAPCONVERSION(${h.context},${crs},674000.,6580000.,10.,0.866025403784439,0.5,1.)`);
  const P2 = (x, y) => P(x, y);
  const centre = A2(P2(0, 0));
  const circle = (r) => e(`IFCCIRCLE(${centre},${f(r)})`);
  const cR5 = e(`IFCTRIMMEDCURVE(${circle(5)},(${P2(5, 0)}),(${P2(0, 5)}),.T.,.CARTESIAN.)`);
  const cR10 = e(`IFCTRIMMEDCURVE(${circle(10)},(IFCPARAMETERVALUE(0.)),(IFCPARAMETERVALUE(90.)),.T.,.PARAMETER.)`);
  const cR12 = e(`IFCTRIMMEDCURVE(${circle(12)},(IFCPARAMETERVALUE(90.)),(IFCPARAMETERVALUE(0.)),.F.,.PARAMETER.)`);
  const k = 15 * Math.SQRT1_2;
  const list15 = e(`IFCCARTESIANPOINTLIST2D(((15.,0.),(${f(k)},${f(k)}),(0.,15.)))`);
  const cR15 = e(`IFCINDEXEDPOLYCURVE(${list15},(IFCARCINDEX((1,2,3))),.F.)`);
  const cR8 = circle(8);
  const poly = (a, b) => e(`IFCPOLYLINE((${P2(...a)},${P2(...b)}))`);
  const r16 = 16 * Math.SQRT1_2;
  const c0 = poly([0, 0], [16, 0]);
  const c45 = poly([0, 0], [r16, r16]);
  const list90 = e("IFCCARTESIANPOINTLIST2D(((0.,0.),(0.,16.)))");
  const c90 = e(`IFCINDEXEDPOLYCURVE(${list90},$,.F.)`);
  const cW = poly([16, 0], [0, 16]);
  const u = [axis(w, "R5", cR5), axis(w, "R10", cR10), axis(w, "R12", cR12), axis(w, "R15", cR15), axis(w, "R8", cR8)];
  const v = [axis(w, "0", c0), axis(w, "45", c45, false), axis(w, "90", c90)];
  const ww = [axis(w, null, cW)];
  const cos = Math.cos(Math.PI / 6);
  const sin = Math.sin(Math.PI / 6);
  const gridPl = LP(h.storeyPl, A3(P(2, 3, 0), D(0, 0, 1), D(cos, sin, 0)));
  const g1 = grid(w, h, schema, { name: "Radiellt", placement: gridPl, u, v, wAxes: ww, type: ".RADIAL." });
  const onGrid = e(`IFCGRIDPLACEMENT(${e(`IFCVIRTUALGRIDINTERSECTION((${u[1]},${v[1]}),(0.,0.))`)},$)`);
  const g2 = grid(w, h, schema, {
    name: "På rutnät", placement: onGrid, u: [axis(w, "X", poly([0, 0], [1, 0]))], v: [axis(w, "Y", poly([0, 0], [0, 1]))],
  });
  // Grid (x, y) -> storey (2, 3) + R30 (x, y).
  const s = (x, y) => [2 + x * cos - y * sin, 3 + x * sin + y * cos];
  const at = (x, y) => LP(h.storeyPl, A3(P(...s(x, y), 0)));
  const a10 = 10 * Math.SQRT1_2;
  const columns = [["R5/0", 5, 0], ["R10/45", a10, a10], ["R15/90", 0, 15]]
    .map(([n, x, y]) => box(w, h, schema, "IFCCOLUMN", `Pelare ${n}`, at(x, y), { x: 0.4, y: 0.4, z: 3 }));
  const wallPl = LP(h.storeyPl, A3(P(...s(0, 0), 0), D(0, 0, 1), D(cos, sin, 0)));
  const wall = box(w, h, schema, "IFCWALL", "Vägg 0", wallPl, { x: 10, y: 0.2, z: 3, centre: [10, 0] });
  contain(w, h, [g1, g2, ...columns, wall]);
  return w.text();
}

// ------------------------------------------------------------- IFC4X3_ADD2

function ifc4x3() {
  const schema = "IFC4X3_ADD2";
  const w = writer(schema, "grids-ifc4x3.ifc");
  const { e, P, D, A3, LP } = w;
  const m = e("IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)");
  const dims = e("IFCDIMENSIONALEXPONENTS(1,0,0,0,0,0,0)");
  const ftFactor = e(`IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(0.3048),${m})`);
  const ft = e(`IFCCONVERSIONBASEDUNIT(${dims},.LENGTHUNIT.,'FOOT',${ftFactor})`);
  const rad = e("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)");
  const h = head(w, { schema, units: [ft, rad], building: [0, 0, 0], storey: { name: "Level 1", z: 10 } });
  const crs = e("IFCPROJECTEDCRS('EPSG:3006','SWEREF99 TM',$,$,$,$,$)");
  e(`IFCMAPCONVERSION(${h.context},${crs},2211000.,21588000.,30.,1.,0.,1.)`);
  const P2 = (x, y) => P(x, y);
  const plist = (a, b) => e(`IFCINDEXEDPOLYCURVE(${e(`IFCCARTESIANPOINTLIST2D(((${f(a[0])},${f(a[1])}),(${f(b[0])},${f(b[1])})),$)`)},$,.F.)`);
  const cA = plist([0, -5], [0, 45]);
  const cB = plist([30, -5], [30, 45]);
  const c1 = e(`IFCPOLYLINE((${P2(-5, 0)},${P2(35, 0)}))`);
  const line2 = e(`IFCLINE(${P2(0, 40)},${e(`IFCVECTOR(${D(1, 0)},1.)`)})`);
  const c2 = e(`IFCTRIMMEDCURVE(${line2},(${P2(-5, 40)}),(${P2(35, 40)}),.T.,.CARTESIAN.)`);
  const cE = e(`IFCELLIPSE(${w.A2(P2(15, 20))},10.,5.)`);
  const cD = e(`IFCLINE(${P2(0, 0)},${e(`IFCVECTOR(${D(1, 1)},1.)`)})`);
  const u = [axis(w, "A", cA), axis(w, "B", cB)];
  const v = [axis(w, "1", c1), axis(w, "2", c2), axis(w, "E", cE)];
  const ww = [axis(w, "D1", cD)];
  const gridPl = LP(h.buildingPl, A3(P(0, 0, 10)));
  const g1 = grid(w, h, schema, { name: "Default Grid", placement: gridPl, u, v, wAxes: ww, type: ".RECTANGULAR." });
  const curve = e(`IFCPOLYLINE((${P(0, 0, 0)},${P(100, 0, 0)}))`);
  const along = e(`IFCPOINTBYDISTANCEEXPRESSION(IFCLENGTHMEASURE(0.),$,$,$,${curve})`);
  const linear = e(`IFCLINEARPLACEMENT($,${e(`IFCAXIS2PLACEMENTLINEAR(${along},$,$)`)},$)`);
  const g2 = grid(w, h, schema, {
    name: "Längs linje", placement: linear,
    u: [axis(w, "X", e(`IFCPOLYLINE((${P2(0, 0)},${P2(1, 0)}))`))], v: [axis(w, "Y", e(`IFCPOLYLINE((${P2(0, 0)},${P2(0, 1)}))`))],
  });
  const at = (x, y) => LP(h.storeyPl, A3(P(x, y, 0)));
  const columns = [["A/1", 0, 0], ["B/1", 30, 0], ["A/2", 0, 40], ["B/2", 30, 40]]
    .map(([n, x, y]) => box(w, h, schema, "IFCCOLUMN", `Column ${n}`, at(x, y), { x: 1, y: 1, z: 10 }));
  const wall = box(w, h, schema, "IFCWALL", "Wall 1", at(0, 0), { x: 30, y: 0.5, z: 10, centre: [15, 0] });
  contain(w, h, [g1, g2, ...columns, wall]);
  return w.text();
}

// ------------------------------------------------- composite curves (review N4, N5)

/**
 * grids-composite-ifc4.ifc: IFC4 in INCHES written as 25.4 MILLI METRE (a conversion-based unit whose factor
 * has a prefix: 0.0254 m, as web-ifc places it). U "K" is an IfcCompositeCurve of three segments: a line
 * (0,0)->(100,0), a quarter arc about (100,50) from -90° to 0° to (150,50), and a line written (150,150)->(150,50)
 * with the segment's SameSense .F., so it runs (150,50)->(150,150). V "1" a line at y = 50. A column at (150, 50).
 */
function composite4() {
  const schema = "IFC4";
  const w = writer(schema, "grids-composite-ifc4.ifc");
  const { e, P, D, A3, A2, LP } = w;
  const mm = e("IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)");
  const dims = e("IFCDIMENSIONALEXPONENTS(1,0,0,0,0,0,0)");
  const inchFactor = e(`IFCMEASUREWITHUNIT(IFCLENGTHMEASURE(25.4),${mm})`);
  const inch = e(`IFCCONVERSIONBASEDUNIT(${dims},.LENGTHUNIT.,'INCH',${inchFactor})`);
  const rad = e("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)");
  const h = head(w, { schema, units: [inch, rad], building: [0, 0, 0], storey: { name: "Plan 1", z: 0 } });
  const P2 = (x, y) => P(x, y);
  const poly = (a, b) => e(`IFCPOLYLINE((${P2(...a)},${P2(...b)}))`);
  const seg = (curve, same = true) => e(`IFCCOMPOSITECURVESEGMENT(.CONTINUOUS.,${same ? ".T." : ".F."},${curve})`);
  const circle = e(`IFCCIRCLE(${A2(P2(100, 50))},50.)`);
  const quarter = e(`IFCTRIMMEDCURVE(${circle},(IFCPARAMETERVALUE(${f(-Math.PI / 2)})),(IFCPARAMETERVALUE(0.)),.T.,.PARAMETER.)`);
  const k = e(`IFCCOMPOSITECURVE((${seg(poly([0, 0], [100, 0]))},${seg(quarter)},${seg(poly([150, 150], [150, 50]), false)}),.F.)`);
  const g1 = grid(w, h, schema, { name: "Sammansatt", placement: LP(h.storeyPl, A3(P(0, 0, 0))), u: [axis(w, "K", k)], v: [axis(w, "1", poly([-10, 50], [160, 50]))] });
  const column = box(w, h, schema, "IFCCOLUMN", "Pelare K/1", LP(h.storeyPl, A3(P(150, 50, 0))), { x: 10, y: 10, z: 100 });
  contain(w, h, [g1, column]);
  return w.text();
}

/**
 * grids-curvesegment-ifc4x3.ifc: IFC4X3_ADD2 in metres. U "S" is an IfcCompositeCurve of an IfcCurveSegment (a
 * placed stretch of a parent curve: Placement, SegmentStart, SegmentLength), which is not read and must be said,
 * not drawn from its ParentCurve alone. U "A" and V "1" are plain polylines.
 */
function curveSegment4x3() {
  const schema = "IFC4X3_ADD2";
  const w = writer(schema, "grids-curvesegment-ifc4x3.ifc");
  const { e, P, A3, A2, LP } = w;
  const m = e("IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)");
  const rad = e("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)");
  const h = head(w, { schema, units: [m, rad], building: [0, 0, 0], storey: { name: "Level 1", z: 0 } });
  const P2 = (x, y) => P(x, y);
  const poly = (a, b) => e(`IFCPOLYLINE((${P2(...a)},${P2(...b)}))`);
  const parent = poly([0, 0], [20, 0]);
  const piece = e(`IFCCURVESEGMENT(.CONTINUOUS.,${A2(P2(5, 0))},IFCLENGTHMEASURE(0.),IFCLENGTHMEASURE(10.),${parent})`);
  const s = e(`IFCCOMPOSITECURVE((${piece}),.F.)`);
  const g1 = grid(w, h, schema, { name: "Segment", placement: LP(h.storeyPl, A3(P(0, 0, 0))), u: [axis(w, "S", s), axis(w, "A", poly([0, -2], [0, 12]))], v: [axis(w, "1", poly([-2, 0], [12, 0]))] });
  contain(w, h, [g1]);
  return w.text();
}

// ------------------------------------------- as Revit writes them (bare .frag fixtures, T21)

/**
 * grids-revit-ifc4.ifc: IFC4 in millimetres, laid out as Revit exports grids: one IfcGrid per storey, each placed
 * relative to the BUILDING at its storey's height and contained in that storey, every axis repeated. Building at
 * (10 000, 20 000, 0); storeys "Plan 1", "Plan 2", "Plan 3" at z 0, 3 500, 7 000.
 *   U "A" x = 0 IfcIndexedPolyCurve over an IfcCartesianPointList2D, no Segments (what Revit writes);
 *   U "B" x = 6 000 the same with Segments (one IfcLineIndex);
 *   U "C" x = 12 000 IfcPolyline of 2D points;
 *   V "1" y = 0 IfcPolyline of 2D points; V "2" y = 6 000 IfcIndexedPolyCurve, 2D; V "3" y = 12 000 the same.
 * Each from -1 000 to 13 000 along its line. A column per storey at A/1, one at C/3 on Plan 1. Plus, on Plan 1, a
 * grid "Extra" that is no copy: U "P3" an IfcPolyline of THREE 3D points at x = 18 000 (z 0: AxisCurve.Dim is 3,
 * against WR1, as some exporters write it) and V "Q" an IfcPolyline of 2D points at y = 3 000, from 17 000 to 19 000.
 * Baked to grids-revit-ifc4-3.4.3.frag (fragments 3.4.3, the server's converter), -3.4.8.frag and -3.6.2.frag (ours).
 */
function revit4() {
  const schema = "IFC4";
  const w = writer(schema, "grids-revit-ifc4.ifc");
  const { e, g, P, A3, LP } = w;
  const mm = e("IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.)");
  const rad = e("IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.)");
  const h = head(w, { schema, units: [mm, rad], building: [10000, 20000, 0], storey: { name: "Plan 1", z: 0 } });
  const storeys = [{ id: h.storey, pl: h.storeyPl, z: 0 }];
  for (const [name, z] of [["Plan 2", 3500], ["Plan 3", 7000]]) {
    const pl = LP(h.buildingPl, A3(P(0, 0, z)));
    storeys.push({ id: e(`IFCBUILDINGSTOREY(${g()},${h.owner},'${name}',$,$,${pl},$,$,.ELEMENT.,${f(z)})`), pl, z });
  }
  e(`IFCRELAGGREGATES(${g()},${h.owner},$,$,${h.building},(${storeys.slice(1).map((s) => s.id).join(",")}))`);
  const list2 = (a, b) => e(`IFCCARTESIANPOINTLIST2D(((${f(a[0])},${f(a[1])}),(${f(b[0])},${f(b[1])})))`);
  const indexed = (a, b, segments = false) => e(`IFCINDEXEDPOLYCURVE(${list2(a, b)},${segments ? "(IFCLINEINDEX((1,2)))" : "$"},.F.)`);
  const poly = (...pts) => e(`IFCPOLYLINE((${pts.map((p) => P(...p)).join(",")}))`);
  for (const [i, storey] of storeys.entries()) {
    const u = [
      axis(w, "A", indexed([0, -1000], [0, 13000])),
      axis(w, "B", indexed([6000, -1000], [6000, 13000], true)),
      axis(w, "C", poly([12000, -1000], [12000, 13000])),
    ];
    const v = [
      axis(w, "1", poly([-1000, 0], [13000, 0])),
      axis(w, "2", indexed([-1000, 6000], [13000, 6000])),
      axis(w, "3", indexed([-1000, 12000], [13000, 12000])),
    ];
    const grid1 = grid(w, h, schema, { name: "Default Grid", placement: LP(h.buildingPl, A3(P(0, 0, storey.z))), u, v });
    const contained = [grid1, box(w, h, schema, "IFCCOLUMN", `Pelare A/1 ${i + 1}`, LP(storey.pl, A3(P(0, 0, 0))), { x: 400, y: 400, z: 3000 })];
    if (i === 0) {
      contained.push(box(w, h, schema, "IFCCOLUMN", "Pelare C/3 1", LP(storey.pl, A3(P(12000, 12000, 0))), { x: 400, y: 400, z: 3000 }));
      contained.push(grid(w, h, schema, {
        name: "Extra", placement: LP(h.buildingPl, A3(P(0, 0, 0))),
        u: [axis(w, "P3", poly([18000, -1000, 0], [18000, 2000, 0], [18000, 5000, 0]))],
        v: [axis(w, "Q", poly([17000, 3000], [19000, 3000]))],
      }));
    }
    e(`IFCRELCONTAINEDINSPATIALSTRUCTURE(${g()},${h.owner},$,$,(${contained.join(",")}),${storey.id})`);
  }
  return w.text();
}

writeFileSync(join(here, "grids-revit-ifc4.ifc"), revit4());
writeFileSync(join(here, "grids-ifc2x3.ifc"), ifc2x3());
writeFileSync(join(here, "grids-ifc4.ifc"), ifc4());
writeFileSync(join(here, "grids-ifc4x3.ifc"), ifc4x3());
writeFileSync(join(here, "grids-composite-ifc4.ifc"), composite4());
writeFileSync(join(here, "grids-curvesegment-ifc4x3.ifc"), curveSegment4x3());
console.log("wrote grids-revit-ifc4.ifc, grids-ifc2x3.ifc, grids-ifc4.ifc, grids-ifc4x3.ifc, grids-composite-ifc4.ifc, grids-curvesegment-ifc4x3.ifc");
