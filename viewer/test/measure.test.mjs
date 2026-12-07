import { test } from "node:test";
import assert from "node:assert/strict";
import { areaOf, candidates, explain, faceAt, planeFaces, sameWay, trianglesOf, wayOf } from "../src/sheet/measure.js";

/** A box's twelve triangles, outward, from `min` to `max` (metres, Y up). */
function box([x0, y0, z0], [x1, y1, z1]) {
  const quad = (a, b, c, d) => [...a, ...b, ...c, ...a, ...c, ...d];
  const p = (x, y, z) => [x, y, z];
  return [
    ...quad(p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)), // +z
    ...quad(p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0)), // -z
    ...quad(p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1)), // +x
    ...quad(p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0)), // -x
    ...quad(p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0)), // +y
    ...quad(p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1)), // -y
  ];
}

// A cladding: 1 m wide (x), 10 m high (y), 0.2 m deep (z), its front towards +z; and an utstick in front of its
// lower half, 0.6 m wide, 0.1 m further out. (The two touch, but are measured as the model has them: both boxes.)
const slab = box([0, 0, 0], [1, 10, 0.2]);
const utstick = box([0.2, 0, 0.2], [0.8, 5, 0.3]);
const triangles = new Float32Array([...slab, ...utstick]);

test("an element's triangles gathered into its plane faces, each with its area", () => {
  const faces = planeFaces(new Float32Array(slab));
  assert.equal(faces.length, 6);
  assert.ok(Math.abs(faces[0].area - 10) < 1e-6, "the front and the back, 1 × 10, first");
  assert.ok(Math.abs(areaOf(faces) - (2 * 10 + 2 * 2 + 2 * 0.2)) < 1e-6);
});

test("a click picks the face it is on; the same way gathers the front at every depth", () => {
  const faces = planeFaces(triangles);
  const front = faceAt(faces, [0.5, 8, 0.2], [0, 0, 1]);
  assert.deepEqual(front.normal.map(Math.round), [0, 0, 1]);
  assert.ok(Math.abs(front.offset - 0.2) < 1e-6);
  // A hit's normal may come back the other way round: the same face.
  assert.equal(faceAt(faces, [0.5, 8, 0.2], [0, 0, -1]).id, front.id);
  // The slab's front (1 × 10) and the utstick's (0.6 × 5) - the back, at z = 0.2 facing -z, is not among them.
  const way = sameWay(faces, front);
  assert.ok(Math.abs(areaOf(way) - (10 + 3)) < 1e-6);
  assert.ok(way.every((f) => f.normal[2] > 0.99));
  assert.equal(trianglesOf(triangles, way).length, way.reduce((n, f) => n + f.triangles.length, 0) * 9);
});

test("the candidates say what a quantity could be, and those within 3 % explain it", () => {
  const faces = planeFaces(triangles);
  const list = candidates(faces, (sv) => sv);
  const front = list.find((c) => c.kind === "way" && c.label.includes("mot 270°") === false && Math.abs(c.area - 13) < 1e-6);
  assert.ok(front, "every face towards the front: 13 m²");
  assert.equal(explain(list, 13.2)[0].area, front.area);
  // The triangles are Float32, as the viewer gives them: the areas are right to a millionth.
  assert.ok(Math.abs(explain(list, 13.2)[0].off - (13 - 13.2) / 13.2) < 1e-6);
  assert.deepEqual(explain(list, 999), []);
  assert.deepEqual(explain(list, 0), []);
});

test("which way a face faces, for a person", () => {
  assert.equal(wayOf([0, 1, 0]), "uppåt");
  assert.equal(wayOf([0, -1, 0]), "nedåt");
  assert.equal(wayOf([1, 0, 0]), "mot 0°");
  assert.equal(wayOf([0, 0, -1]), "mot 90°");
  assert.equal(wayOf([0, 0.5, 0.866]), "mot 270°, lutande");
});

test("the same way for every face chosen: the front and a side marked are both ways, each at every depth", async () => {
  const { sameWays } = await import("../src/sheet/measure.js");
  const faces = planeFaces(triangles);
  const front = faceAt(faces, [0.5, 8, 0.2], [0, 0, 1]);
  // The utstick's side towards +x, at x = 0.8: with it, the slab's side at x = 1 too.
  const side = faceAt(faces, [0.8, 2, 0.25], [1, 0, 0]);
  const both = sameWays(faces, [front, side]);
  // The fronts (10 + 3) and the sides towards +x: the slab's (10 × 0.2) and the utstick's (5 × 0.1).
  assert.ok(Math.abs(areaOf(both) - (10 + 3 + 2 + 0.5)) < 1e-5);
  assert.ok(both.every((f) => f.normal[2] > 0.99 || f.normal[0] > 0.99));
  // One face chosen: the same as sameWay.
  assert.deepEqual(sameWays(faces, [front]).map((f) => f.id), sameWay(faces, front).map((f) => f.id));
  assert.deepEqual(sameWays(faces, []), []);
});
