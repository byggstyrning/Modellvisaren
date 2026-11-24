import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { MAX_HATCH_LINES, apply, dashPattern, dashed, hatch, readAnnotations } from "../src/annotations.js";
import { inkOf } from "../src/annotation-view.js";

const W = createRequire(import.meta.url)("web-ifc");

// An IFC4 sheet in millimetres the way thin-ifc's --ostskivor writes one: a
// dashed blue line 25 mm wide in a curve set whose other curve has an arc
// segment, a white fill with a hole hatched at 45° (degrees, the file's angle
// unit), a black fill without hatching, and a text in a styled font.
const IFC = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('s.ifc','2026-11-13T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC4'));
ENDSEC;
DATA;
#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#2=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);
#3=IFCMEASUREWITHUNIT(IFCPLANEANGLEMEASURE(0.0174532925199433),#2);
#4=IFCDIMENSIONALEXPONENTS(0,0,0,0,0,0,0);
#5=IFCCONVERSIONBASEDUNIT(#4,.PLANEANGLEUNIT.,'DEGREE',#3);
#6=IFCUNITASSIGNMENT((#1,#5));
#10=IFCCARTESIANPOINT((0.,0.,0.));
#11=IFCAXIS2PLACEMENT3D(#10,$,$);
#12=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,0.01,#11,$);
#13=IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Annotation','Model',*,*,*,*,#12,$,.MODEL_VIEW.,$);
#14=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'P',$,$,$,$,(#12),#6);
#15=IFCLOCALPLACEMENT($,#11);
#20=IFCCOLOURRGB($,0.1,0.25,0.55);
#21=IFCCURVESTYLEFONTPATTERN(400.,100.);
#22=IFCCURVESTYLEFONT('Dash',(#21));
#23=IFCCURVESTYLE($,#22,IFCPOSITIVELENGTHMEASURE(25.),#20,$);
#24=IFCCARTESIANPOINTLIST2D(((0.,0.),(1000.,0.)),$);
#25=IFCINDEXEDPOLYCURVE(#24,$,.F.);
#27=IFCCARTESIANPOINTLIST2D(((0.,0.),(1000.,1000.),(2000.,0.),(3000.,0.)),$);
#28=IFCINDEXEDPOLYCURVE(#27,(IFCARCINDEX((1,2,3)),IFCLINEINDEX((3,4))),.F.);
#29=IFCGEOMETRICCURVESET((#25,#28));
#26=IFCSTYLEDITEM(#29,(#23),$);
#30=IFCSHAPEREPRESENTATION(#13,'Annotation','GeometricCurveSet',(#29));
#31=IFCPRODUCTDEFINITIONSHAPE($,$,(#30));
#32=IFCANNOTATION('1YvctVUKr0kugbFTf53O9L',$,'lines',$,'LINEWORK',#15,#31,$);
#40=IFCCOLOURRGB($,1.,1.,1.);
#41=IFCCOLOURRGB($,0.,0.,0.);
#42=IFCCURVESTYLE($,$,IFCPOSITIVELENGTHMEASURE(0.1),#41,$);
#43=IFCCARTESIANPOINT((0.,0.));
#44=IFCFILLAREASTYLEHATCHING(#42,IFCPOSITIVELENGTHMEASURE(100.),$,#43,45.);
#45=IFCFILLAREASTYLE('hatched',(#40,#44),.T.);
#46=IFCCARTESIANPOINTLIST2D(((0.,0.),(1000.,0.),(1000.,1000.),(0.,1000.),(0.,0.)),$);
#47=IFCINDEXEDPOLYCURVE(#46,$,.F.);
#48=IFCCARTESIANPOINTLIST2D(((400.,400.),(600.,400.),(600.,600.),(400.,600.),(400.,400.)),$);
#49=IFCINDEXEDPOLYCURVE(#48,$,.F.);
#50=IFCANNOTATIONFILLAREA(#47,(#49));
#51=IFCSTYLEDITEM(#50,(#45),$);
#52=IFCFILLAREASTYLE('solid',(#41),.T.);
#53=IFCANNOTATIONFILLAREA(#47,$);
#54=IFCSTYLEDITEM(#53,(#52),$);
#55=IFCSHAPEREPRESENTATION(#13,'Annotation','Annotation2D',(#50,#53));
#56=IFCPRODUCTDEFINITIONSHAPE($,$,(#55));
#57=IFCANNOTATION('2YvctVUKr0kugbFTf53O9L',$,'fill',$,'FILL_AREA',#15,#56,$);
#60=IFCTEXTSTYLEFORDEFINEDFONT(#20,$);
#61=IFCTEXTSTYLEFONTMODEL('Arial',('Arial'),'italic',$,'bold',IFCPOSITIVELENGTHMEASURE(175.));
#62=IFCTEXTSTYLE('Arial 175',#60,$,#61,$);
#63=IFCAXIS2PLACEMENT2D(#43,$);
#64=IFCPLANAREXTENT(860.,350.);
#65=IFCTEXTLITERALWITHEXTENT('PLAN 01',#63,.RIGHT.,#64,'bottom-left');
#66=IFCSTYLEDITEM(#65,(#62),$);
#67=IFCSHAPEREPRESENTATION(#13,'Annotation','Annotation2D',(#65));
#68=IFCPRODUCTDEFINITIONSHAPE($,$,(#67));
#69=IFCANNOTATION('3YvctVUKr0kugbFTf53O9L',$,'name',$,'TEXT',#15,#68,.TEXT.);
ENDSEC;
END-ISO-10303-21;
`;

let read = null;
async function styled() {
  if (!read) {
    const api = new W.IfcAPI();
    await api.Init();
    const id = api.OpenModel(new TextEncoder().encode(IFC), { COORDINATE_TO_ORIGIN: false });
    read = readAnnotations(api, id, W);
    api.CloseModel(id);
  }
  return read;
}

const near = (a, b, eps = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) < eps);

/** Segment ends as [[x, y, z], [x, y, z]] pairs. */
const pairs = (flat) => {
  const out = [];
  for (let i = 0; i < flat.length; i += 6) {
    out.push([flat.slice(i, i + 3), flat.slice(i + 3, i + 6)]);
  }
  return out;
};

test("a curve style gives the stroke its colour and width, and its font cuts the dashes", async () => {
  const { annotations, styles, skipped } = await styled();
  assert.deepEqual(skipped, {});
  const lines = annotations.find((a) => a.name === "lines");
  // Both curves take the curve set's style: nothing is drawn unstyled.
  assert.equal(lines.lines.length, 0);
  assert.equal(lines.strokes.length, 1);
  const [stroke] = lines.strokes;
  assert.deepEqual(styles[stroke.style], { colour: [0.1, 0.25, 0.55], width: 0.025 });
  // The straight metre, dashed 400 on and 100 off: 0-0.4 and 0.5-0.9 along X.
  const straight = pairs(stroke.lines).filter(([a, b]) => a[2] === 0 && b[2] === 0 && b[0] <= 1);
  assert.deepEqual(straight.slice(0, 2).map(([a, b]) => [a[0], b[0]]), [[0, 0.4], [0.5, 0.9]]);
});

test("an arc segment of an indexed poly curve is drawn round, through its middle point", async () => {
  const { annotations } = await styled();
  const points = annotations.find((a) => a.name === "lines").strokes.flatMap((s) => pairs(s.lines)).flat();
  // The arc from (0, 0) through (1, 1) to (2, 0) m: its top is the IFC's (1, 1), the viewer's (1, 0, -1).
  assert.ok(points.some((p) => near(p, [1, 0, -1], 0.07)), "a point near the arc's top");
  // A chord would run along y 0 from 0 to 2; the arc's pieces at x 1 are a metre off it.
  assert.ok(!points.some((p) => near(p, [1, 0, 0], 0.05)), "no chord across the arc");
  assert.ok(points.every((p) => Math.abs(p[1]) < 1e-9), "all in the plane");
});

test("a fill area: its colour with the hole kept, its hatching clipped to it, no outline", async () => {
  const { annotations, styles } = await styled();
  const fill = annotations.find((a) => a.name === "fill");
  assert.equal(fill.fills.length, 2);
  const [white, black] = fill.fills;
  assert.deepEqual(white.colour, [1, 1, 1]);
  assert.equal(white.rings.length, 2);
  assert.deepEqual(white.rings[1], [400, 400, 600, 400, 600, 600, 400, 600]);
  assert.deepEqual(black.colour, [0, 0, 0]);
  assert.equal(black.rings.length, 1);
  // The plane's matrix takes the area's millimetres to the viewer's metres, Y up.
  assert.ok(near(apply(white.matrix, [1000, 1000, 0]), [1, 0, -1]));

  // The hatching: 0.1 mm black lines at 45°, 100 mm apart; the boundary itself is not drawn.
  assert.equal(fill.lines.length, 0);
  assert.equal(fill.strokes.length, 1);
  const [hatching] = fill.strokes;
  assert.deepEqual(styles[hatching.style], { colour: [0, 0, 0], width: 0.0001 });
  const segments = pairs(hatching.lines);
  assert.ok(segments.length > 10, `${segments.length} hatch segments`);
  for (const [a, b] of segments) {
    // At 45° in the IFC: in the viewer x grows as z falls.
    assert.ok(Math.abs(b[0] - a[0] + (b[2] - a[2])) < 1e-4);
    const mid = [(a[0] + b[0]) / 2, -(a[2] + b[2]) / 2];
    const inHole = mid[0] > 0.4 + 1e-6 && mid[0] < 0.6 - 1e-6 && mid[1] > 0.4 + 1e-6 && mid[1] < 0.6 - 1e-6;
    assert.ok(!inHole, `a hatch line crosses the hole at ${mid}`);
    assert.ok(mid.every((v) => v >= -1e-6 && v <= 1 + 1e-6), `a hatch line outside the area at ${mid}`);
  }
});

test("a text style gives the colour, font and one line's height", async () => {
  const { annotations } = await styled();
  const [text] = annotations.find((a) => a.name === "name").texts;
  assert.equal(text.text, "PLAN 01");
  assert.deepEqual(text.colour, [0.1, 0.25, 0.55]);
  assert.equal(text.font, "Arial");
  assert.equal(text.bold, true);
  assert.equal(text.italic, true);
  assert.equal(text.background, null);
  // The font's 175 mm, not the extent's 350.
  assert.ok(Math.abs(text.height - 0.175) < 1e-12);
});

test("dashes: a pattern walks on across corners, a dot is drawn short", () => {
  const corner = [[0, 0, 0], [3, 0, 0], [3, 3, 0]];
  assert.deepEqual(pairs(dashed(corner, dashPattern([[2, 1]], 0.1))), [
    [[0, 0, 0], [2, 0, 0]],
    [[3, 0, 0], [3, 2, 0]],
  ]);
  assert.deepEqual(dashPattern([[0, 1]], 0.1), [0.1, 0.9]);
  // No gap: nothing to dash.
  assert.equal(dashPattern([[1, 0]], 0.1), null);
  assert.equal(pairs(dashed(corner, null)).length, 2);
  // A phase starts the walk inside the pattern.
  assert.deepEqual(pairs(dashed([[0, 0, 0], [3, 0, 0]], [2, 1], 1)), [[[0, 0, 0], [1, 0, 0]], [[2, 0, 0], [3, 0, 0]]]);
});

test("hatching: lines clipped to the area, even-odd over the holes, and a limit", () => {
  const square = [0, 0, 10, 0, 10, 10, 0, 10];
  const lines = pairs(hatch([square], { angle: 0, spacing: [0, 2.5] }));
  // The line along the top edge grazes it and is not cut: half-open.
  assert.deepEqual(lines.map(([a, b]) => [a[1], a[0], b[0]]), [[0, 0, 10], [2.5, 0, 10], [5, 0, 10], [7.5, 0, 10]]);
  const hole = [4, 4, 6, 4, 6, 6, 4, 6];
  const holed = pairs(hatch([square, hole], { angle: 0, spacing: [0, 5] }));
  assert.deepEqual(holed.map(([a, b]) => [a[1], a[0], b[0]]), [[0, 0, 10], [5, 0, 4], [5, 6, 10]]);
  assert.equal(hatch([square], { angle: 0, spacing: [0, 1e-6] }), null);
  assert.ok(MAX_HATCH_LINES >= 1000);
});

test("ink: black and white change places on the dark theme only", () => {
  assert.deepEqual(inkOf([0, 0, 0], "dark"), [0.92, 0.92, 0.92]);
  assert.deepEqual(inkOf([1, 1, 1], "dark"), [0.12, 0.12, 0.12]);
  assert.deepEqual(inkOf([0.1, 0.25, 0.55], "dark"), [0.1, 0.25, 0.55]);
  assert.deepEqual(inkOf([0, 0, 0], "light"), [0, 0, 0]);
  assert.equal(inkOf(null, "dark"), null);
});

test("line widths are metres, made pixels per vertex in three's fat-line shader", async () => {
  const { LineMaterial } = await import("three/examples/jsm/lines/LineMaterial.js");
  const { metreWideLines } = await import("../src/annotation-view.js");
  const material = metreWideLines(new LineMaterial({ linewidth: 0.018 }));
  const shader = { uniforms: {}, vertexShader: material.vertexShader };
  material.onBeforeCompile(shader);
  // A three upgrade that changes the shader text would leave widths as pixels: caught here.
  assert.ok(shader.vertexShader.includes("pixelsWide"), "the width line was found and replaced");
  assert.ok(!/offset \*= linewidth;/.test(shader.vertexShader));
  assert.ok(shader.vertexShader.includes("uniform float maxPixels;"));
  assert.equal(shader.uniforms.maxPixels.value, 24);
  assert.equal(material.linewidth, 0.018);
  assert.equal(material.customProgramCacheKey(), "metre-wide-lines");
});
