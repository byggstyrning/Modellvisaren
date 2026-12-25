import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { apply, viewerFrame } from "../src/annotations.js";
import { ARC_SAG_M, bool, gridCopies, gridsFromStored, gridsToViewer, hiddenCopies, pointLayout, readGrids, strideOf, UNLISTED_AXES } from "../src/grids.js";

const W = createRequire(import.meta.url)("web-ifc");
const fixture = (name) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

async function open(name, coordinateToOrigin = false) {
  const api = new W.IfcAPI();
  await api.Init();
  const id = api.OpenModel(fixture(name), { COORDINATE_TO_ORIGIN: coordinateToOrigin });
  return { api, id };
}

const near = (a, b, eps = 1e-5) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < eps);
const ends = (axis) => [axis.points[0], axis.points[axis.points.length - 1]];
const byTag = (grid) => Object.fromEntries(grid.axes.map((a) => [a.tag ?? "(none)", a]));

/**
 * Each element's centre in the viewer's frame, from web-ifc's OWN meshes - the
 * geometry the model is drawn from - by element name (the box's middle).
 */
function centres(api, id) {
  const boxes = new Map();
  api.StreamAllMeshes(id, (mesh) => {
    const line = api.GetLine(id, mesh.expressID);
    const name = line?.Name?.value ?? String(mesh.expressID);
    const box = boxes.get(name) ?? { lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] };
    for (let g = 0; g < mesh.geometries.size(); g++) {
      const placed = mesh.geometries.get(g);
      const geometry = api.GetGeometry(id, placed.geometryExpressID);
      const v = api.GetVertexArray(geometry.GetVertexData(), geometry.GetVertexDataSize());
      const m = placed.flatTransformation;
      for (let k = 0; k < v.length; k += 6) {
        const p = apply(m, [v[k], v[k + 1], v[k + 2]]);
        for (let i = 0; i < 3; i++) {
          box.lo[i] = Math.min(box.lo[i], p[i]);
          box.hi[i] = Math.max(box.hi[i], p[i]);
        }
      }
      geometry.delete();
    }
    boxes.set(name, box);
  });
  return new Map([...boxes].map(([name, { lo, hi }]) => [name, { centre: lo.map((v, i) => (v + hi[i]) / 2), lo, hi }]));
}

/** Where two straight axes cross, in the viewer's frame (x, z), from the drawn data. */
function crossing(a, b, frame) {
  const [p1, p2] = ends(a).map((p) => apply(frame, p));
  const [q1, q2] = ends(b).map((p) => apply(frame, p));
  const d1 = [p2[0] - p1[0], p2[2] - p1[2]];
  const d2 = [q2[0] - q1[0], q2[2] - q1[2]];
  const den = d1[0] * d2[1] - d1[1] * d2[0];
  const t = ((q1[0] - p1[0]) * d2[1] - (q1[2] - p1[2]) * d2[0]) / den;
  return [p1[0] + t * d1[0], p1[2] + t * d1[1]];
}

test("booleans as web-ifc gives them", () => {
  assert.equal(bool({ type: 3, value: false }), false);
  assert.equal(bool({ value: "F" }), false);
  assert.equal(bool(".T."), true);
  assert.equal(bool(undefined), true);
});

test("IFC2X3, millimetres: a 2D placement turned 90°, a storey chain, SameSense, a parameter-trimmed and an unbounded IfcLine", async () => {
  const { api, id } = await open("grids-ifc2x3.ifc");
  const out = readGrids(api, id, W);
  api.CloseModel(id);
  assert.equal(out.schema, "IFC2X3");
  assert.equal(out.grids.length, 1);
  const [grid] = out.grids;
  assert.equal(grid.name, "Rutnät");
  assert.equal(grid.elevation, 3);
  assert.deepEqual(grid.container, { id: grid.container.id, type: "IfcBuildingStorey", name: "Plan 1" });
  // Local (x, y) mm is world (10 000 - y, 20 000 + x, 3 000) mm - by hand, from the file's placements.
  const t = byTag(grid);
  assert.deepEqual(grid.axes.map((a) => `${a.list}${a.tag}`), ["U1", "U2", "U3", "VA", "VB"]);
  assert.deepEqual(ends(t["1"]), [[11, 20, 3], [1, 20, 3]]);
  // IfcLine Pnt (6000, 0), Dir (0, 1) x 1000, trimmed at parameters -1 and 9: y -1000..9000.
  assert.deepEqual(ends(t["2"]), [[11, 26, 3], [1, 26, 3]]);
  // SameSense .F.: the axis runs against its polyline (12000, -1000) -> (12000, 9000).
  assert.equal(t["3"].sameSense, false);
  assert.deepEqual(ends(t["3"]), [[1, 32, 3], [11, 32, 3]]);
  assert.deepEqual(ends(t.A), [[10, 19, 3], [10, 33, 3]]);
  // Unbounded IfcLine at y = 8000: over x -1000..13000 (the other axes), a tenth further each way.
  assert.equal(t.B.bounded, false);
  assert.deepEqual(ends(t.B), [[2, 17.6, 3], [2, 34.4, 3]]);
  // The FootPrint representation repeats axes 1, 3 and A: still five axes, each once.
  assert.equal(grid.axes.length, 5);
  assert.equal(out.refused.length, 1);
  assert.match(out.refused[0].reason, /no ObjectPlacement/);
  assert.equal(out.mapConversion, null);
});

test("IFC4, metres and degrees: a radial grid turned 30°, arcs by point, by parameter and against their sense, an indexed arc, a ring, a W axis without a tag", async () => {
  const { api, id } = await open("grids-ifc4.ifc");
  const out = readGrids(api, id, W);
  api.CloseModel(id);
  const [grid] = out.grids;
  assert.equal(grid.predefinedType, "RADIAL");
  assert.equal(grid.elevation, 4);
  const t = byTag(grid);
  // World = (102, 53, 4) + R30 (x, y): by hand.
  const c = Math.cos(Math.PI / 6);
  const s = 0.5;
  const w = (x, y) => [102 + x * c - y * s, 53 + x * s + y * c, 4];
  const close = (a, b) => assert.ok(near(a, b, 1e-5), `${JSON.stringify(a)} != ${JSON.stringify(b)}`);
  close(t.R5.points[0], w(5, 0));
  close(t.R5.points.at(-1), w(0, 5));
  close(t.R10.points[0], w(10, 0));
  close(t.R10.points.at(-1), w(0, 10));
  // From 90° to 0° AGAINST the circle: the same quarter, from its top end; its middle at 45°.
  close(t.R12.points[0], w(0, 12));
  close(t.R12.points.at(-1), w(12, 0));
  const m = 12 * Math.SQRT1_2;
  assert.ok(t.R12.points.some((p) => near(p, w(m, m), 1e-4)));
  for (const p of [...t.R5.points, ...t.R10.points, ...t.R12.points, ...t.R15.points]) {
    const [x, y] = [p[0] - 102, p[1] - 53];
    const local = [x * c + y * s, -x * s + y * c];
    assert.ok(local[0] > -1e-6 && local[1] > -1e-6, "every arc stays in the first quarter");
  }
  close(t.R15.points[0], w(15, 0));
  // Chords no further than ARC_SAG_M from the true arc (review N1: 64 a circle sagged 1.8 cm at r 15 m).
  for (const axis of [t.R5, t.R10, t.R12, t.R15, t.R8]) {
    const r = Math.hypot(axis.points[0][0] - 102, axis.points[0][1] - 53);
    for (let k = 1; k < axis.points.length; k++) {
      const mid = axis.points[k - 1].map((v, i) => (v + axis.points[k][i]) / 2);
      assert.ok(r - Math.hypot(mid[0] - 102, mid[1] - 53) <= ARC_SAG_M + 1e-9, `${axis.tag}: sag over ${ARC_SAG_M}`);
    }
  }
  close(t.R15.points.at(-1), w(0, 15));
  // The whole ring: closed, one label (gridsToViewer).
  close(t.R8.points[0], t.R8.points.at(-1));
  close(t["45"].points[0], w(16 * Math.SQRT1_2, 16 * Math.SQRT1_2));
  close(t["45"].points.at(-1), w(0, 0));
  close(t["90"].points.at(-1), w(0, 16));
  assert.equal(t["(none)"].list, "W");
  close(t["(none)"].points[0], w(16, 0));
  assert.equal(out.refused.length, 1);
  assert.match(out.refused[0].reason, /IfcGridPlacement/);
  assert.deepEqual(out.mapConversion, { eastings: 674000, northings: 6580000, orthogonalHeight: 10, xAxisAbscissa: 0.866025403784439, xAxisOrdinate: 0.5, scale: 1 });
  const drawn = gridsToViewer(out);
  const labels = drawn.annotations[0].texts.map((x) => x.text);
  assert.equal(labels.filter((x) => x === "R8").length, 1);
  assert.equal(labels.filter((x) => x === "R10").length, 2);
  // Two per tagged open axis, one for the ring, none for the untagged one, and none at the centre the three rays
  // share (review N2): each ray keeps its outer one.
  assert.equal(labels.length, 2 * 7 + 1 - 3, "tags at the shared centre are left out");
  assert.equal(labels.filter((x) => x === "0").length, 1);
});

test("IFC4X3_ADD2, feet: placed relative to the building, contained in the storey, a 45° unbounded IfcLine, an IfcEllipse refused, an IfcLinearPlacement refused", async () => {
  const { api, id } = await open("grids-ifc4x3.ifc");
  const out = readGrids(api, id, W);
  api.CloseModel(id);
  const [grid] = out.grids;
  assert.equal(grid.container.name, "Level 1");
  assert.ok(Math.abs(grid.elevation - 3.048) < 1e-9);
  const t = byTag(grid);
  const ft = (...v) => v.map((x) => x * 0.3048);
  assert.ok(near(ends(t.A).flat(), [...ft(0, -5, 10), ...ft(0, 45, 10)]));
  assert.ok(near(ends(t.B).flat(), [...ft(30, -5, 10), ...ft(30, 45, 10)]));
  assert.ok(near(ends(t["2"]).flat(), [...ft(-5, 40, 10), ...ft(35, 40, 10)]));
  // Through (0, 0) at 45°: the others project on it from t -2.5 to 37.5 ft, padded by 4.
  assert.ok(near(ends(t.D1).flat(), [...ft(-6.5, -6.5, 10), ...ft(41.5, 41.5, 10)]));
  assert.deepEqual(out.refused.map((r) => r.reason), ["AxisCurve type IfcEllipse is not read", "placement chain holds IfcLinearPlacement, which is not followed"]);
});

for (const [name, crossings] of [
  ["grids-ifc2x3.ifc", { "Pelare 1/A": ["1", "A"], "Pelare 2/A": ["2", "A"], "Pelare 1/B": ["1", "B"], "Pelare 3/B": ["3", "B"] }],
  ["grids-ifc4.ifc", { "Pelare R5/0": null, "Pelare R10/45": null, "Pelare R15/90": null }],
  ["grids-ifc4x3.ifc", { "Column A/1": ["A", "1"], "Column B/1": ["B", "1"], "Column A/2": ["A", "2"], "Column B/2": ["B", "2"] }],
]) {
  for (const toOrigin of [false, true]) {
    test(`${name}${toOrigin ? ", moved to the origin" : ""}: the drawn grid crosses where web-ifc's own columns stand, at their feet`, async () => {
      const { api, id } = await open(name, toOrigin);
      const placed = centres(api, id);
      const data = readGrids(api, id, W);
      api.CloseModel(id);
      const frame = viewerFrame(1, data.coordination);
      const [grid] = data.grids;
      const t = byTag(grid);
      // The grid's plane is the columns' feet (each stands on its storey's floor).
      const gridY = apply(frame, grid.axes[0].points[0])[1];
      for (const [column, pair] of Object.entries(crossings)) {
        const box = placed.get(column);
        assert.ok(box, `${column} was meshed`);
        assert.ok(Math.abs(box.lo[1] - gridY) < 1e-4, `${column}: foot at ${box.lo[1]}, grid at ${gridY}`);
        if (pair) {
          const at = crossing(t[pair[0]], t[pair[1]], frame);
          assert.ok(near(at, [box.centre[0], box.centre[2]], 1e-4), `${column}: grid ${at}, column ${[box.centre[0], box.centre[2]]}`);
        } else {
          // Radial: the column's centre lies on its arc (radius from the grid's centre) and on its ray.
          const [r, deg] = column.split(" ")[1].split("/").map((x) => Number(x.replace("R", "")));
          const o = apply(frame, t["0"].points[0]);
          assert.ok(Math.abs(Math.hypot(box.centre[0] - o[0], box.centre[2] - o[2]) - r) < 1e-4, `${column} on R${r}`);
          const ray = t[String(deg)];
          const far = apply(frame, ray.sameSense ? ray.points.at(-1) : ray.points[0]);
          const angle = (p) => Math.atan2(p[2] - o[2], p[0] - o[0]);
          assert.ok(Math.abs(angle(box.centre) - angle(far)) < 1e-4, `${column} on ray ${deg}`);
        }
      }
    });
  }
}

test("copies of one grid (one per storey) are one set; the lowest is drawn, under a cut the storey's", () => {
  const axis = (tag, list, a, b) => ({ tag, list, points: [a, b] });
  const grid = (id, z, dx = 0) => ({ id, elevation: z, axes: [axis("A", "U", [0 + dx, 0, z], [0 + dx, 10, z]), axis("1", "V", [0, 0, z], [10, 0, z])] });
  const data = { grids: [grid(3, 7), grid(1, 0), grid(2, 3.5), grid(4, 0, 0.0004), grid(5, 0, 0.5)] };
  const sets = gridCopies(data);
  // 1, 4 (0.4 mm off) and 2, 3 are copies; 5 is half a metre off: a grid of its own.
  assert.deepEqual(sets.map((s) => s.ids), [[1, 4, 2, 3], [5]]);
  assert.deepEqual([...hiddenCopies(sets)].sort(), [2, 3, 4]);
  assert.deepEqual([...hiddenCopies(sets, 4.7)].sort(), [1, 3, 4]);
  assert.deepEqual([...hiddenCopies(sets, -2)].sort(), [2, 3, 4]);
  // A cut 3 cm under the copy at 3.5 keeps the one below on screen, never the one it clips (review S1).
  assert.deepEqual([...hiddenCopies(sets, 3.47)].sort(), [1, 2, 3]);
  assert.deepEqual([...hiddenCopies(sets, 3.5)].sort(), [1, 2, 3]);
  assert.deepEqual([...hiddenCopies(sets, 3.502)].sort(), [1, 3, 4]);
});

test("fragments' stored grid data, read as the fallback, lands where our reader puts the same axes", async () => {
  const FRAGS = await import("@thatopen/fragments");
  for (const name of ["grids-ifc4x3.ifc", "grids-ifc4.ifc"]) {
    const importer = new FRAGS.IfcImporter();
    importer.wasm = { path: new URL("../node_modules/web-ifc/", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"), absolute: true };
    importer.webIfcSettings = { COORDINATE_TO_ORIGIN: true };
    const warn = console.warn;
    console.warn = () => {};
    let bytes;
    try {
      bytes = await importer.process({ bytes: fixture(name), raw: true });
    } finally {
      console.warn = warn;
    }
    const model = new FRAGS.SingleThreadedFragmentsModel("m", bytes, true);
    await model.ready;
    const ids = model.getItemsOfCategories([/^ThatOpenGrid$/]).ThatOpenGrid ?? [];
    const stored = (await model.getItemsData(ids, {})).map((d) => JSON.parse(d.data.value));
    const fallback = gridsFromStored(stored, null, { version: (await model.getMetadata()).version });
    const { api, id } = await open(name, true);
    api.StreamAllMeshes(id, () => {});
    const ours = readGrids(api, id, W);
    api.CloseModel(id);
    const inViewer = (data, axis) => axis.points.map((p) => apply(viewerFrame(1, data.coordination), p));
    const mine = byTag(ours.grids[0]);
    // Fragments also keeps a grid it cannot place (IfcGridPlacement): at the identity, which ours refuses.
    const theirs = fallback.grids.find((g) => g.id === ours.grids[0].id);
    let compared = 0;
    for (const axis of theirs.axes) {
      const a = inViewer(fallback, axis);
      const b = inViewer(ours, mine[axis.tag ?? "(none)"]);
      // Fragments ignores SameSense: compare as a segment, either way round.
      const same = (p, q) => near(p[0], q[0], 1e-4) && near(p.at(-1), q.at(-1), 1e-4);
      assert.ok(same(a, b) || same(a, [...b].reverse()), `${name} ${axis.tag}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
      compared++;
    }
    assert.ok(compared >= 3, `${name}: ${compared} axes compared`);
    // What fragments leaves out is said, not lost.
    assert.ok(fallback.refused.length >= 3, `${name}: ${fallback.refused.length} refused`);
  }
});

// ------------------------------------------- the reviewer's files (test/fixtures/grids-review)

/** Distance from `p` to the polyline `pts` (3D). */
function toPolyline(p, pts) {
  let best = Infinity;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1];
    const b = pts[k];
    const ab = b.map((v, i) => v - a[i]);
    const len2 = ab.reduce((s, v) => s + v * v, 0) || 1;
    const t = Math.max(0, Math.min(1, p.reduce((s, v, i) => s + (v - a[i]) * ab[i], 0) / len2));
    best = Math.min(best, Math.hypot(...p.map((v, i) => v - (a[i] + t * ab[i]))));
  }
  return best;
}

const REVIEW = ["t1_ifc2x3_mm_deep_chain", "t2_ifc4_m_radial_line_wcs_map", "t3_ifc4x3_ft_storeys_triangular", "t4_ifc4_mm_noplacement_2d_circle"];
for (const name of REVIEW) {
  test(`reviewer's ${name}: every axis where its expected.json says, columns of web-ifc on the same frame`, async () => {
    const expected = JSON.parse(readFileSync(new URL(`./fixtures/grids-review/${name}.expected.json`, import.meta.url), "utf8"));
    const { api, id } = await open(`grids-review/${name}.ifc`);
    // web-ifc's own column placements, world metres (its mesh frame is Y up).
    const columns = {};
    api.StreamAllMeshes(id, (mesh) => {
      const m = mesh.geometries.get(0).flatTransformation;
      columns[api.GetLine(id, mesh.expressID)?.GlobalId?.value] = [m[12], -m[14]];
    });
    const out = readGrids(api, id, W);
    api.CloseModel(id);
    let axes = 0;
    for (const grid of expected.grids) {
      const mine = out.grids.find((g) => g.guid === grid.globalId);
      if (grid.placement === null) {
        // Invalid by HasPlacement: refused and said, not drawn at the origin.
        assert.equal(mine, undefined, `${grid.name} drawn without a placement`);
        assert.ok(out.refused.some((r) => r.name === grid.name && /ObjectPlacement/.test(r.reason)), `${grid.name} not reported`);
        continue;
      }
      assert.ok(mine, `${grid.name} read`);
      for (const axis of grid.axes) {
        const got = mine.axes.find((a) => a.list === axis.family && (a.tag ?? null) === (axis.tag ?? null));
        assert.ok(got, `${grid.name} ${axis.family} ${axis.tag}`);
        if (axis.must_cover) {
          // Unbounded: drawn through every point it must cover.
          for (const p of axis.must_cover) {
            assert.ok(toPolyline(p, got.points) < 1e-6, `${axis.tag} misses ${p}`);
          }
        } else {
          assert.ok(near(got.points[0], axis.start, 1e-5), `${grid.name} ${axis.tag} start ${got.points[0]} != ${axis.start}`);
          assert.ok(near(got.points.at(-1), axis.end, 1e-5), `${grid.name} ${axis.tag} end ${got.points.at(-1)} != ${axis.end}`);
          for (const p of axis.points ?? []) {
            // A point on the true curve lies at most the chords' sag from the drawn one.
            assert.ok(toPolyline(p, got.points) < ARC_SAG_M + 1e-6, `${axis.tag}: ${p} is off the drawn curve`);
          }
        }
        axes++;
      }
    }
    assert.ok(axes > 0);
    // The context's WorldCoordinateSystem: web-ifc places the columns without it (t2's is at (500, 200)), and so
    // does readGrids; the columns sit on the expected 'origin', not 'origin_wcs'.
    for (const column of expected.columns) {
      assert.ok(near(columns[column.globalId], column.origin.slice(0, 2), 1e-4), `${column.name}: web-ifc ${columns[column.globalId]} vs ${column.origin}`);
    }
  });
}


test("an IfcCompositeCurve axis: its segments in order, one reversed by its SameSense, its arc; inches written in millimetres", async () => {
  const { api, id } = await open("grids-composite-ifc4.ifc");
  const placed = centres(api, id);
  const out = readGrids(api, id, W);
  api.CloseModel(id);
  assert.deepEqual(out.refused, []);
  const k = byTag(out.grids[0]).K;
  const inch = 0.0254;
  // (0,0) -> (100,0) -> the quarter about (100,50) -> (150,50) -> (150,150), in inches, as metres (review N4: the
  // unit's 25.4 MILLI METRE is 0.0254 m, not 25.4).
  assert.ok(near(k.points[0], [0, 0, 0]));
  assert.ok(near(k.points.at(-1), [150 * inch, 150 * inch, 0]));
  assert.ok(k.points.some((p) => near(p, [100 * inch, 0, 0])), "the line's end");
  assert.ok(k.points.some((p) => near(p, [150 * inch, 50 * inch, 0])), "the arc's end, where the reversed line starts");
  const mid = [100 + 50 * Math.SQRT1_2, 50 - 50 * Math.SQRT1_2, 0].map((v) => v * inch);
  assert.ok(toPolyline(mid, k.points) < ARC_SAG_M + 1e-6, "the arc's middle");
  // In order: x never goes back along the way.
  for (let i = 1; i < k.points.length; i++) {
    assert.ok(k.points[i][0] >= k.points[i - 1][0] - 1e-9, "segments in order");
  }
  // web-ifc's own column stands where K meets V "1", in metres, so geometry and grid share the unit.
  const column = placed.get("Pelare K/1");
  assert.ok(near([column.centre[0], -column.centre[2]], [150 * inch, 50 * inch], 1e-4), `column at ${column.centre}`);
});

test("an IfcCompositeCurve of IFC4X3 IfcCurveSegments is refused and said, not drawn from its ParentCurve", async () => {
  const { api, id } = await open("grids-curvesegment-ifc4x3.ifc");
  const out = readGrids(api, id, W);
  api.CloseModel(id);
  assert.deepEqual(out.grids[0].axes.map((a) => a.tag), ["A", "1"]);
  assert.equal(out.refused.length, 1);
  assert.equal(out.refused[0].tag, "S");
  assert.match(out.refused[0].reason, /IfcCurveSegment/);
});

// ------------------------------------------ bare .frag files, baked by 3.4.3 (the server), 3.4.8 (T21) and 3.6.2

/** What a .frag stores for its grids, read as the viewer reads it (engine/model.js storedGrids). */
async function stored(name) {
  const FRAGS = await import("@thatopen/fragments");
  const model = new FRAGS.SingleThreadedFragmentsModel("m", fixture(name), false);
  await model.ready;
  const found = model.getItemsOfCategories([/^IFCGRID$/i, /^ThatOpenGrid$/]);
  const data = await model.getItemsData(found.ThatOpenGrid ?? [], { attributesDefault: false, attributes: ["data"] });
  return { items: (found.IFCGRID ?? []).length, stored: data.map((d) => JSON.parse(d.data.value)), version: (await model.getMetadata())?.version ?? null };
}

test("pointLayout: decided once per .frag, by the stamp, else by the numbers; refused when they cannot tell", () => {
  // Stamped 3.4.8 to 3.6.2: triples.
  assert.deepEqual(pointLayout([[0, 0, 0, 1, 0, 0]], "3.4.8"), { stride: 3 });
  assert.deepEqual(pointLayout([[0, 0, 5, 1, 0, 5]], "3.6.2"), { stride: 3 });
  // Unstamped, a count that no triple writer makes: 3.4.3, read curve by curve (pairs; an odd count as triples).
  assert.deepEqual(pointLayout([[0, 0, 1, 0], [0, 0, 0, 1, 0, 0, 2, 0, 0]], null), { stride: "file" });
  // Unstamped, every count a multiple of 3 with z 0: 3.4.5 to 3.4.7.
  assert.deepEqual(pointLayout([[0, 0, 0, 1, 0, 0], [3, 4, 0, 5, 6, 0]], null), { stride: 3 });
  // Unstamped, multiples of 3 but a z not 0: either writer; refused.
  const unsure = pointLayout([[0, 0, 1, 0, 2, 0]], null);
  assert.equal(unsure.stride, null);
  assert.match(unsure.reason, /cannot tell how fragments wrote its points/);
  // A stamp newer than any read: triples only when the numbers agree.
  assert.deepEqual(pointLayout([[0, 0, 0, 1, 0, 0]], "9.0.0"), { stride: 3 });
  assert.equal(pointLayout([[0, 0, 1, 0]], "9.0.0").stride, null);
  assert.equal(pointLayout([[0, 0, 0, 1, 2, 3]], "not a version").stride, null);
  // Cutting one curve.
  assert.equal(strideOf([0, 0, 1, 0], { stride: "file" }), 2);
  assert.equal(strideOf([0, 0, 0, 1, 0, 0, 2, 0, 0], { stride: "file" }), 3);
  assert.equal(strideOf([0, 0, 1], { stride: "file" }), null);
  assert.equal(strideOf([0, 0, 1, 0], { stride: 3 }), null);
  assert.equal(strideOf([0, 0, 0, 1, 0, 0], { stride: 3 }), 3);
});

test("an unstamped .frag whose numbers cannot tell the writer refuses every grid, with the reason, and draws none", () => {
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const data = gridsFromStored([{ id: 7, transform: I, uAxes: [{ tag: "A", curve: [0, 0, 1, 0, 2, 0] }], vAxes: [] }, { id: 8, transform: I, uAxes: [], vAxes: [{ tag: "1", curve: [0, 0, 0, 1, 5, 2] }] }], 2);
  assert.equal(data.grids.length, 0);
  assert.deepEqual(data.refused.map((r) => r.grid), [7, 8]);
  assert.ok(data.refused.every((r) => /cannot tell how fragments wrote its points/.test(r.reason)));
});

test("an unstamped writer's list of what it left out is said to be incomplete; a stamped one's is not", () => {
  const I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const items = [{ id: 7, transform: I, uAxes: [{ tag: "A", curve: [0, 0, 0, 1, 0, 0] }], vAxes: [] }];
  const old = gridsFromStored(items, 1);
  assert.equal(old.complete, false);
  assert.equal(old.note, UNLISTED_AXES);
  const stamped = gridsFromStored(items, 1, { version: "3.4.8" });
  assert.equal(stamped.complete, true);
  assert.equal(stamped.note, null);
});

for (const name of ["t2_ifc4_m_radial_line_wcs_map", "t3_ifc4x3_ft_storeys_triangular"]) {
  test(`${name} baked by the unstamped 3.4.7 draws every axis where its 3.4.8 bake does (review M1)`, async () => {
    const old = await stored(`grids-review/${name}-3.4.7.frag`);
    const ref = await stored(`grids-review/${name}-3.4.8.frag`);
    assert.equal(old.version, null, "3.4.7 stamps no version");
    assert.equal(ref.version, "3.4.8");
    const a = gridsFromStored(old.stored, old.items, { version: old.version });
    const b = gridsFromStored(ref.stored, ref.items, { version: ref.version });
    assert.equal(a.complete, false);
    assert.ok(!a.refused.some((r) => /cannot tell/.test(r.reason)), JSON.stringify(a.refused));
    const axes = (d) => d.grids.flatMap((g) => g.axes.map((x) => ({ key: `${g.id} ${x.list} ${x.tag}`, points: x.points })));
    const mine = axes(a);
    const theirs = new Map(axes(b).map((x) => [x.key, x.points]));
    assert.equal(mine.length, theirs.size);
    assert.equal(mine.length, name.startsWith("t2") ? 6 : 10);
    for (const { key, points } of mine) {
      assert.deepEqual(points, theirs.get(key), key);
    }
  });
}

for (const version of ["3.4.3", "3.4.7", "3.4.8", "3.6.2"]) {
  test(`a bare .frag baked by fragments ${version}: every axis where the IFC path puts it, the copies once, the storey's under a cut`, async () => {
    const found = await stored(`grids-revit-ifc4-${version}.frag`);
    assert.equal(found.version, version === "3.4.3" || version === "3.4.7" ? null : version, "the writer is told by the .frag's metadata (3.4.3 and 3.4.7 stamp none)");
    const fallback = gridsFromStored(found.stored, found.items, { version: found.version });
    // The IFC path, in the same frame: web-ifc moved to the origin as the importer does.
    const { api, id } = await open("grids-revit-ifc4.ifc", true);
    api.StreamAllMeshes(id, () => {});
    const ours = readGrids(api, id, W);
    api.CloseModel(id);
    assert.deepEqual(fallback.refused, [], JSON.stringify(fallback.refused));
    assert.equal(fallback.grids.length, ours.grids.length);
    // 3.6.2 stores the grid's Name too; before it there is none to read.
    assert.deepEqual(fallback.grids.map((g) => g.name).sort(),
      version === "3.6.2" ? ["Default Grid", "Default Grid", "Default Grid", "Extra"] : ["", "", "", ""]);
    const viewer = (data, p) => apply(viewerFrame(1, data.coordination), p);
    let compared = 0;
    let worst = 0;
    for (const grid of ours.grids) {
      const theirs = fallback.grids.find((g) => g.id === grid.id);
      assert.ok(theirs, `grid #${grid.id} in the .frag`);
      assert.equal(theirs.axes.length, grid.axes.length, `grid #${grid.id}: every axis`);
      for (const axis of grid.axes) {
        const other = theirs.axes.find((a) => a.tag === axis.tag && a.list === axis.list);
        assert.ok(other, `${axis.list} ${axis.tag}`);
        assert.equal(other.points.length, axis.points.length, `${axis.tag}: as many points`);
        axis.points.forEach((p, i) => {
          const a = viewer(ours, p);
          const b = viewer(fallback, other.points[i]);
          worst = Math.max(worst, ...a.map((v, k) => Math.abs(v - b[k])));
          compared++;
        });
      }
    }
    assert.ok(worst < 1e-5, `largest deviation ${worst} m`);
    assert.equal(compared, 2 * (3 * 6 + 1) + 3, "every point of every axis");
    // Three copies of "Default Grid" (one per storey) and "Extra": two sets; the lowest drawn, under a cut the storey's.
    const sets = gridCopies(fallback);
    assert.deepEqual(sets.map((s) => s.ids.length).sort(), [1, 3]);
    const copiesSet = sets.find((s) => s.ids.length === 3);
    const elevations = copiesSet.elevations;
    assert.ok(Math.abs(elevations[1] - elevations[0] - 3.5) < 1e-6 && Math.abs(elevations[2] - elevations[0] - 7) < 1e-6, `elevations ${elevations}`);
    assert.deepEqual([...hiddenCopies([copiesSet])], copiesSet.ids.slice(1));
    assert.deepEqual([...hiddenCopies([copiesSet], elevations[0] + 3.5 + 1.2)].sort(), [copiesSet.ids[0], copiesSet.ids[2]].sort());
  });
}

for (const name of ["t2_ifc4_m_radial_line_wcs_map", "t3_ifc4x3_ft_storeys_triangular"]) {
  test(`${name} baked by 3.6.2 draws and refuses what its 3.4.8 bake does, and names its grids`, async () => {
    const [now, ref] = await Promise.all(["3.6.2", "3.4.8"].map((v) => stored(`grids-review/${name}-${v}.frag`)));
    assert.equal(now.version, "3.6.2");
    const [a, b] = [now, ref].map((s) => gridsFromStored(s.stored, s.items, { version: s.version }));
    assert.equal(a.complete, true);
    assert.deepEqual(a.grids.map((g) => g.axes), b.grids.map((g) => g.axes));
    assert.deepEqual(a.refused, b.refused);
    assert.deepEqual(a.grids.map((g) => g.name), name.startsWith("t2") ? ["Radiellt", "Rektangulärt"] : ["Plan 1 rutnät", "Plan 2 triangulärt"]);
  });
}

test("a .frag whose every axis drops out reports a grid with nothing drawn, never a grid", () => {
  // Three numbers make no two points, however the writer wrote them.
  const data = gridsFromStored([{ id: 7, transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], uAxes: [{ tag: "A", curve: [0, 0, 0] }], vAxes: [] }], 1);
  assert.equal(data.grids.length, 0);
  assert.deepEqual(data.refused.map((r) => r.reason), [
    "fragments stored 3 numbers for the axis, not two points or more",
    "no axis of the grid could be drawn from what fragments stored",
  ]);
});
