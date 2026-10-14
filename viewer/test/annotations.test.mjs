import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { DEFAULT_HEIGHT_M, apply, packCache, readAnnotations, unpackCache, viewerFrame } from "../src/annotations.js";

const W = createRequire(import.meta.url)("web-ifc");

// A storey-less IFC2X3 in millimetres with three annotations: a text with a
// font size, a text without one beside a polyline, and an arc. The first is
// placed at (10 m, 20 m, 3 m) and turned 90° about Z.
const IFC = `ISO-10303-21;
HEADER;
FILE_DESCRIPTION((''),'2;1');
FILE_NAME('t.ifc','2026-10-14T00:00:00',(''),(''),'','','');
FILE_SCHEMA(('IFC2X3'));
ENDSEC;
DATA;
#1=IFCSIUNIT(*,.LENGTHUNIT.,.MILLI.,.METRE.);
#2=IFCSIUNIT(*,.PLANEANGLEUNIT.,$,.RADIAN.);
#3=IFCUNITASSIGNMENT((#1,#2));
#10=IFCCARTESIANPOINT((0.,0.,0.));
#11=IFCAXIS2PLACEMENT3D(#10,$,$);
#12=IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,0.01,#11,$);
#13=IFCPROJECT('0YvctVUKr0kugbFTf53O9L',$,'P',$,$,$,$,(#12),#3);
#20=IFCCARTESIANPOINT((10000.,20000.,3000.));
#21=IFCDIRECTION((0.,0.,1.));
#22=IFCDIRECTION((0.,1.,0.));
#23=IFCAXIS2PLACEMENT3D(#20,#21,#22);
#24=IFCLOCALPLACEMENT($,#23);
#30=IFCCARTESIANPOINT((0.,0.,500.));
#31=IFCAXIS2PLACEMENT3D(#30,$,$);
#32=IFCTEXTLITERAL('D33 R''w 33 dB',#31,.RIGHT.);
#33=IFCTEXTSTYLEFONTMODEL('font',$,$,$,$,IFCLENGTHMEASURE(400.));
#34=IFCTEXTSTYLE('ts',$,$,#33);
#35=IFCPRESENTATIONSTYLEASSIGNMENT((#34));
#36=IFCSTYLEDITEM(#32,(#35),$);
#37=IFCSHAPEREPRESENTATION(#12,'Annotation','Annotation2D',(#32));
#38=IFCPRODUCTDEFINITIONSHAPE($,$,(#37));
#39=IFCANNOTATION('1YvctVUKr0kugbFTf53O9L',$,'D33',$,$,#24,#38);
#40=IFCLOCALPLACEMENT($,#11);
#41=IFCCARTESIANPOINT((0.,0.));
#42=IFCCARTESIANPOINT((1000.,0.));
#43=IFCPOLYLINE((#41,#42));
#44=IFCAXIS2PLACEMENT2D(#41,$);
#45=IFCTEXTLITERAL('plain',#44,.RIGHT.);
#46=IFCGEOMETRICCURVESET((#43));
#47=IFCSHAPEREPRESENTATION(#12,'Annotation','Annotation2D',(#45,#46));
#48=IFCPRODUCTDEFINITIONSHAPE($,$,(#47));
#49=IFCANNOTATION('2YvctVUKr0kugbFTf53O9L',$,'note',$,$,#40,#48);
#50=IFCCIRCLE(#44,1000.);
#51=IFCTRIMMEDCURVE(#50,(IFCPARAMETERVALUE(0.)),(IFCPARAMETERVALUE(1.5707963267949)),.T.,.PARAMETER.);
#52=IFCSHAPEREPRESENTATION(#12,'Annotation','Curve2D',(#51));
#53=IFCPRODUCTDEFINITIONSHAPE($,$,(#52));
#54=IFCANNOTATION('3YvctVUKr0kugbFTf53O9L',$,'arc',$,$,#40,#53);
ENDSEC;
END-ISO-10303-21;
`;

async function open() {
  const api = new W.IfcAPI();
  await api.Init();
  const id = api.OpenModel(new TextEncoder().encode(IFC), { COORDINATE_TO_ORIGIN: false });
  return { api, id };
}

const near = (a, b, eps = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) < eps);

test("the frame: metres, Y up, the IFC's -Y as the viewer's Z", () => {
  assert.ok(near(apply(viewerFrame(0.001), [10000, 20000, 3000]), [10, 3, -20]));
});

test("text, curves and an arc come out of an IFC2X3 in the viewer's frame", async () => {
  const { api, id } = await open();
  const { annotations, skipped } = readAnnotations(api, id, W);
  api.CloseModel(id);
  assert.deepEqual(skipped, {});
  assert.deepEqual(annotations.map((a) => a.name), ["D33", "note", "arc"]);

  const [tag, note, arc] = annotations;
  assert.equal(tag.texts.length, 1);
  const text = tag.texts[0];
  assert.equal(text.text, "D33 R'w 33 dB");
  assert.equal(text.height, 0.4);                         // the font model's 400 mm
  assert.equal(text.align, "bottom-left");
  // At the annotation's placement, 0.5 m up: (10, 3.5, -20) in the viewer.
  assert.ok(near(text.matrix.slice(12, 15), [10, 3.5, -20]));
  // Turned 90° about the IFC's Z: the reading direction is the IFC's +Y, the viewer's -Z.
  assert.ok(near(text.matrix.slice(0, 3), [0, 0, -1]));
  // A rigid placement: the axes stay unit length, the text is sized by `height`.
  assert.ok(Math.abs(Math.hypot(...text.matrix.slice(4, 7)) - 1) < 1e-9);

  assert.equal(note.texts[0].height, DEFAULT_HEIGHT_M);
  assert.deepEqual(note.lines, [0, 0, 0, 1, 0, 0]);

  // A quarter circle of 1 m from +X to +Y in the IFC: ends at (1, 0, 0) and (0, 0, -1).
  const ends = [arc.lines.slice(0, 3), arc.lines.slice(-3)];
  assert.ok(near(ends[0], [1, 0, 0], 1e-4) && near(ends[1], [0, 0, -1], 1e-4));
});

test("a cache entry carries the annotations after the .frag, and an old one still loads", () => {
  const frag = new Uint8Array([1, 2, 3, 4, 5]);
  const data = { annotations: [{ id: 7, name: "å", texts: [], lines: [0, 1, 2, 3, 4, 5] }], skipped: {} };
  const back = unpackCache(packCache(frag, data));
  assert.deepEqual([...back.frag], [1, 2, 3, 4, 5]);
  assert.deepEqual(back.annotations, data);
  const old = unpackCache(frag);
  assert.equal(old.frag, frag);
  assert.equal(old.annotations, null);
});
